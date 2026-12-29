import { createRoot } from 'react-dom/client'
import { WarehouseQuickAdd } from '../src/features/guide/WarehouseControls'

export function mountPendingFixture(element: HTMLElement) {
  const root = createRoot(element)
  root.render(<WarehouseQuickAdd places={[]} add={() => true} duplicate={() => {}} />)
  return () => root.unmount()
}
