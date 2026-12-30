import { connection } from '../../services/sharedItinerary'
import type { TripPlace } from '../trips/tripModels'

export type VoteChoice = 'want' | 'neutral' | 'no'
export interface WarehouseVote { placeId: string; uid: string; name: string; choice: VoteChoice }
export interface VoteAccess { tripId: string; uid: string; canVote: boolean }
export type WarehouseSort = 'newest' | 'name' | 'want'

export async function authorizeWarehouseViewer(tripId: string, uid: string, token: string) {
  const client = await connection
  if (!client || client.auth.currentUser?.uid !== uid) throw new Error('NOT_ALLOWED')
  await client.firestore.setDoc(client.firestore.doc(client.db, 'tripWarehouseReaders', tripId, 'users', uid), { token })
}

export function sortWarehouse(places: TripPlace[], votes: WarehouseVote[], sort: WarehouseSort) {
  const count = (id: string, choice: VoteChoice) => votes.filter(vote => vote.placeId === id && vote.choice === choice).length
  return places.map((place, index) => ({ place, index })).sort((a, b) => {
    const newest = (Date.parse(b.place.warehouseAddedAt ?? '') || 0) - (Date.parse(a.place.warehouseAddedAt ?? '') || 0)
    if (sort === 'name') {
      const an = a.place.name.trim(), bn = b.place.name.trim()
      return (!an && !bn ? 0 : !an ? 1 : !bn ? -1 : an.localeCompare(bn, 'zh-Hant')) || a.index - b.index
    }
    if (sort === 'want') return count(b.place.id, 'want') - count(a.place.id, 'want')
      || count(a.place.id, 'no') - count(b.place.id, 'no') || newest || a.index - b.index
    return newest || a.index - b.index
  }).map(item => item.place)
}

export function watchWarehouseVotes(tripId: string, loaded: (votes: WarehouseVote[]) => void, failed: () => void) {
  let active = true, stop: (() => void) | undefined
  void connection?.then(({ firestore, db }) => {
    if (!active) return
    stop = firestore.onSnapshot(firestore.collection(db, 'tripWarehouseVotes', tripId, 'entries'), { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
      loaded(snapshot.docs.map(doc => doc.data() as WarehouseVote).filter(vote =>
        typeof vote.placeId === 'string' && typeof vote.uid === 'string' && typeof vote.name === 'string'
        && ['want', 'neutral', 'no'].includes(vote.choice)))
    }, failed)
  }).catch(failed)
  return () => { active = false; stop?.() }
}

export async function toggleWarehouseVote(access: VoteAccess, placeId: string, choice: VoteChoice) {
  const client = await connection
  if (!client || !access.canVote || client.auth.currentUser?.uid !== access.uid) throw new Error('NOT_ALLOWED')
  const { firestore, db, auth } = client
  const user = auth.currentUser!
  const token = await user.getIdTokenResult()
  if (auth.currentUser !== user) throw new Error('NOT_ALLOWED')
  const tokenName = token.claims.name
  const name = typeof tokenName === 'string' && tokenName.trim() && tokenName.length <= 254
    && !tokenName.includes('@') && tokenName.toLowerCase() !== user.email?.toLowerCase() ? tokenName : '旅伴'
  const ref = firestore.doc(db, 'tripWarehouseVotes', access.tripId, 'entries', `${placeId}_${access.uid}`)
  await firestore.runTransaction(db, async transaction => {
    const previous = await transaction.get(ref)
    if (previous.data()?.choice === choice) transaction.delete(ref)
    else {
      const trip = await transaction.get(firestore.doc(db, 'trips', access.tripId))
      const places = trip.data()?.places
      const placeIndex = Array.isArray(places) ? places.findIndex(place => place?.id === placeId) : -1
      if (placeIndex < 0) throw new Error('PLACE_NOT_FOUND')
      transaction.set(ref, { placeId, placeIndex, uid: access.uid, name, choice, updatedAt: firestore.serverTimestamp() })
    }
  })
}
