import { connection } from '../../services/sharedItinerary'
import { inviteOwnerName, newShareToken, shareUrl, validShareToken, viewProjection, type TripShareSettings } from './tripSharingModels'
import { tripShareLink } from './tripModels'
import type { Trip } from './tripModels'

export class ViewLookupWait extends Error {
  constructor(readonly seconds: number) { super('VIEW_LOOKUP_WAIT') }
}

export async function memberViewLink(id: string) {
  const client = await connection
  const endpoint = import.meta.env.VITE_AI_IMPORT_URL
  const user = client?.auth.currentUser
  if (!client || !endpoint || !user) throw new Error('UNAVAILABLE')
  const lookup = async () => fetch(new URL('/member-view-link/' + id, endpoint), { method:'POST', headers:{ Authorization:'Bearer ' + await user.getIdToken() } })
  const waitSeconds = async (response: Response) => {
    const data: unknown = await response.json().catch(() => null)
    const result = data as { error?:unknown; retryAfter?:unknown } | null
    if (result?.error !== 'LOOKUP_REQUIRED' || !Number.isSafeInteger(result.retryAfter) || (result.retryAfter as number) < 0 || (result.retryAfter as number) > 3600) throw new Error('UNAVAILABLE')
    return result.retryAfter as number
  }
  let response = await lookup()
  if (response.status === 409) {
    const seconds = await waitSeconds(response)
    if (seconds > 0) throw new ViewLookupWait(seconds)
    // A second member may create the marker first; after any rejected write,
    // ask the Worker again so it can recheck this caller's current access.
    try { await client.firestore.setDoc(client.firestore.doc(client.db, 'tripViewLookupRequests', id), { uid:user.uid, at:client.firestore.serverTimestamp() }) } catch { /* The Worker rechecks the current state. */ }
    response = await lookup()
  }
  if (response.status === 409) throw new ViewLookupWait(await waitSeconds(response))
  if (!response.ok) throw new Error('UNAVAILABLE')
  const data: unknown = await response.json()
  const token = (data as { viewToken?: unknown } | null)?.viewToken
  if (token === null) return ''
  if (typeof token !== 'string' || (token !== id && !validShareToken(token))) throw new Error('UNAVAILABLE')
  return token === id ? tripShareLink(id) : shareUrl(id, 'view', token)
}

export function watchShareSettings(id: string, loaded: (settings: TripShareSettings | null) => void, failed: () => void) {
  let active = true
  let stop: (() => void) | undefined
  void connection?.then(({ firestore, db }) => {
    if (!active) return
    stop = firestore.onSnapshot(firestore.doc(db, 'tripShareSettings', id), { includeMetadataChanges: true }, snapshot => {
      if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
        loaded(snapshot.exists() ? snapshot.data() as TripShareSettings : null)
      }
    }, failed)
  }).catch(failed)
  return () => { active = false; stop?.() }
}

export async function changeShareSettings(id: string, action: 'enableView' | 'disableView' | 'rotateEdit' | 'dismissNotice') {
  const client = await connection
  if (!client) throw new Error('UNAVAILABLE')
  const { firestore, db, auth } = client
  const settingsRef = firestore.doc(db, 'tripShareSettings', id)
  const tripRef = firestore.doc(db, 'trips', id)
  const token = newShareToken()
  await firestore.runTransaction(db, async tx => {
    const trip = (await tx.get(tripRef)).data() as Trip | undefined
    const prior = (await tx.get(settingsRef)).data() as TripShareSettings | undefined
    if (!trip || trip.sharingVersion !== 2 || !prior) throw new Error('INVALID_TRIP')
    const next = { ...prior, revision: prior.revision + 1, updatedAt: firestore.serverTimestamp() }
    if (action === 'enableView' && !prior.viewLinkToken) {
      next.viewLinkToken = token
      tx.set(firestore.doc(db, 'tripViewLinks', token), viewProjection(trip, id))
    }
    if (action === 'disableView' && prior.viewLinkToken) {
      next.viewLinkToken = null
      tx.delete(firestore.doc(db, 'tripViewLinks', prior.viewLinkToken))
    }
    if (action === 'rotateEdit') {
      next.editLinkToken = token
      tx.set(firestore.doc(db, 'tripEditLinks', token), { tripId: id, ownerUid: trip.owner, createdAt: firestore.serverTimestamp() })
      tx.set(firestore.doc(db, 'tripInvitePreviews', token), {
        tripId: id, title: trip.title, inviter: inviteOwnerName(auth.currentUser?.displayName),
      })
      tx.delete(firestore.doc(db, 'tripEditLinks', prior.editLinkToken))
    }
    if (action === 'dismissNotice') tx.update(settingsRef, { migrationNoticeSeenAt: firestore.serverTimestamp(), revision: next.revision, updatedAt: next.updatedAt })
    else tx.set(settingsRef, next)
  })
}

export async function readInvitePreview(id: string, token: string) {
  const client = await connection
  if (!client) return null
  const { firestore, db } = client
  const snapshot = await firestore.getDocFromServer(firestore.doc(db, 'tripInvitePreviews', token))
  const data = snapshot.data()
  return data?.tripId === id ? { title: String(data.title), inviter: String(data.inviter) } : null
}

export async function backfillInvitePreview(trip: Trip, token: string) {
  const client = await connection
  if (!client || client.auth.currentUser?.uid !== trip.owner) return
  const { firestore, db, auth } = client
  const ref = firestore.doc(db, 'tripInvitePreviews', token)
  const existing = await readInvitePreview(trip.id, token).catch(() => null)
  if (existing) return
  await firestore.setDoc(ref, {
    tripId: trip.id,
    title: trip.title,
    inviter: inviteOwnerName(auth.currentUser?.displayName),
  })
}
