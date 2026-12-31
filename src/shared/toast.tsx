import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type Toast = { message:string; action?:{ label:string; run:()=>void }; error?:boolean }
const eventName = 'journey-toast'
export function showToast(message:string, action?:Toast['action'], error = false) {
  window.dispatchEvent(new CustomEvent<Toast>(eventName, { detail:{ message, action, error } }))
}

export function ToastHost() {
  const [toast,setToast] = useState<(Toast & { sequence:number }) | null>(null)
  const [target,setTarget] = useState<HTMLElement>(document.body)
  const sequence = useRef(0)
  useEffect(()=>{
    const updateTarget=()=>{
      const modal=Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal')).at(-1)
      setTarget(modal && !modal.classList.contains('trip-confirm-dialog') ? modal : document.body)
    }
    const receive=(event:Event)=>{
      updateTarget()
      const next=(event as CustomEvent<Toast>).detail
      const id=++sequence.current
      setToast(previous=>previous?.action && !next.action
        ? { ...next, message:`${next.message} 可復原上一項操作。`, action:previous.action, sequence:id }
        : { ...next, sequence:id })
    }
    const observer=new MutationObserver(updateTarget)
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']})
    window.addEventListener(eventName,receive)
    return ()=>{observer.disconnect();window.removeEventListener(eventName,receive)}
  },[])
  useEffect(()=>{
    if (!toast) return
    const timer=window.setTimeout(()=>setToast(null),toast.action ? 8000 : 4000)
    return ()=>window.clearTimeout(timer)
  },[toast])
  if (!toast) return null
  return createPortal(<div key={toast.sequence} className="app-toast" role={toast.error ? 'alert' : 'status'} aria-live={toast.error ? 'assertive' : 'polite'}>
    <span>{toast.message}</span>{toast.action && <button type="button" onClick={()=>{const run=toast.action!.run;setToast(null);run()}}>{toast.action.label}</button>}
    <button type="button" aria-label="關閉通知" onClick={()=>setToast(null)}>×</button>
  </div>,target)
}
