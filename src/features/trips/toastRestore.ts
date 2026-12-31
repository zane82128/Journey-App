import type { Trip, TripStop } from './tripModels'

export function canRestoreDeletedStop(trip: Trip, stop: TripStop): boolean {
  return (!stop.placeId || trip.places.some(place => place.id === stop.placeId))
    && trip.days.every(day => day.stops.every(item => item.id !== stop.id))
}
