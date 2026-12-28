import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidenceKey, readEvidence, storeEvidence, safeSuggestedTime } from '../worker/ai/placeSchedule.mjs'

test('public evidence is exact-identity scoped, expires and excludes trip scheduling', () => {
  const place = { title: 'Cafe', address: 'Hanoi', pin: [21.01, 105.85] }
  const research = 'Verified public source https://example.org/cafe'
  storeEvidence(place, research, 'https://example.org/cafe', 100)
  assert.equal(readEvidence(place, 100 + 30 * 60 * 1000 - 1), research)
  assert.equal(readEvidence({ ...place, pin: [21.02, 105.85] }, 101), '')
  assert.equal(readEvidence({ ...place, title: 'Other' }, 101), '')
  assert.equal(readEvidence(place, 100 + 30 * 60 * 1000), '')
  assert.equal(evidenceKey({ ...place, pin: undefined }), '')
  storeEvidence(place, research, 'https://unrelated.example/', 200)
  assert.equal(readEvidence(place, 201), '')
  const day = { stops: ['10:00–11:30 · Museum', '12:00 · Lunch', '18:30 · Dinner'], timedNotes: '15:00–16:00 · Tour' }
  assert.equal(safeSuggestedTime(day, '11:00', 'restaurant'), '13:00')
  assert.equal(safeSuggestedTime(day, '16:00', 'attraction'), '16:00')
  assert.equal(safeSuggestedTime(day, '10:00', 'attraction'), '')
  assert.equal(safeSuggestedTime({ stops:['09:00–08:00 · Overnight'],timedNotes:'' }, '12:00', 'restaurant'), '')
  assert.equal(safeSuggestedTime({ stops:['00:00–23:59 · All day'],timedNotes:'' }, '', 'restaurant'), '')
})
