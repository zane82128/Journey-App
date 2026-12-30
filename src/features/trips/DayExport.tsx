import { useEffect, useRef, useState } from 'react'
import { Copy, X } from 'lucide-react'
import { dayExportText } from './tripExport'
import { copyDay } from './dayClipboard'
import type { Trip } from './tripModels'
import '../ai/aiDayImport.css'

export default function DayExport({ trip, dayId, close, copied, returnFocus }: { trip:Trip; dayId:string; close:()=>void; copied:()=>void; returnFocus?:HTMLElement | null }) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [error,setError]=useState('')
  const text=dayExportText(trip,dayId)
  useEffect(()=>{
    const active=document.activeElement
    const previous=returnFocus ?? (active instanceof HTMLElement ? active.closest('details')?.querySelector('summary') ?? active : active)
    dialog.current?.showModal()
    return ()=>{ dialog.current?.close(); if(previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true}) }
  },[])
  return <dialog ref={dialog} className="trip-edit-dialog motion-dialog ai-day-dialog day-export-dialog" aria-labelledby="day-export-title" onCancel={event=>{event.preventDefault();close()}}>
    <section className="trip-edit-sheet ai-day-sheet">
      <header><h2 id="day-export-title">匯出這一天</h2><button type="button" className="icon-button" aria-label="關閉單日匯出" onClick={close}><X size={20}/></button></header>
      <p>複製後，在同一頁面的單日匯入選擇「貼上剛複製的這一天」，可保留原始資料。</p>
      <label>單日匯出內容<textarea readOnly rows={12} value={text} onFocus={event=>event.currentTarget.select()} /></label>
      <div className="actions"><button type="button" className="button" onClick={()=>void copyDay(trip,dayId,text).then(()=>{copied();close()}).catch(()=>setError('無法複製，請選取文字手動複製。'))}><Copy size={18}/>複製這一天</button><button type="button" className="map" onClick={close}>關閉</button></div>
      {error && <p role="alert">{error}</p>}
    </section>
  </dialog>
}
