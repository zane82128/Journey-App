import { useEffect, useRef, useState } from 'react'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { MapPin } from './tripModels'
import './dayRouteMap.css'

type Point={id:string;title:string;pin:MapPin}
export default function DayRouteMap({points}:{points:Point[]}) {
  const element=useRef<HTMLDivElement>(null)
  const mapRef=useRef<L.Map | null>(null)
  const [unlocked,setUnlocked]=useState(false)
  useEffect(()=>{setUnlocked(false)},[points])
  useEffect(()=>{
    if (!element.current || !points.length) return
    const map=L.map(element.current,{scrollWheelZoom:false,dragging:false,touchZoom:false,doubleClickZoom:false,boxZoom:false,keyboard:false,zoomControl:true})
    mapRef.current=map
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:0,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'}).addTo(map)
    const latlngs=points.map(point=>L.latLng(point.pin.lat,point.pin.lng))
    const markers=L.layerGroup().addTo(map)
    latlngs.forEach((point,index)=>L.marker(point,{icon:L.divIcon({className:'route-map-marker',html:`<span>${index+1}</span>`,iconSize:[30,30],iconAnchor:[15,15]}),title:points[index].title,keyboard:true}).addTo(markers))
    L.polyline(latlngs,{color:'#315c47',weight:3}).addTo(map)
    const arrows=L.layerGroup().addTo(map)
    const drawArrows=()=>{arrows.clearLayers();for(let i=1;i<latlngs.length;i++){
      const a=map.project(latlngs[i-1]),b=map.project(latlngs[i]);if(a.distanceTo(b)<1) continue
      const midpoint=map.unproject(a.add(b).divideBy(2));const angle=Math.atan2(b.x-a.x,a.y-b.y)*180/Math.PI
      L.marker(midpoint,{interactive:false,keyboard:false,icon:L.divIcon({className:'route-map-arrow',html:`<span style="transform:rotate(${angle}deg)"></span>`,iconSize:[22,22],iconAnchor:[11,11]})}).addTo(arrows)
    }}
    if(latlngs.length===1) map.setView(latlngs[0],15);else map.fitBounds(L.latLngBounds(latlngs),{padding:[28,28],maxZoom:16})
    drawArrows();map.on('zoomend',drawArrows)
    return ()=>{mapRef.current=null;map.remove()}
  },[points])
  useEffect(()=>{const map=mapRef.current;if(!map)return;if(unlocked){map.dragging.enable();map.touchZoom.enable();map.doubleClickZoom.enable();map.keyboard.enable()}else{map.dragging.disable();map.touchZoom.disable();map.doubleClickZoom.disable();map.keyboard.disable()}},[unlocked,points])
  return <div className="route-map-shell">{!unlocked && <button type="button" className="route-map-unlock" onClick={()=>setUnlocked(true)}>{'\u9ede\u4e00\u4e0b\u555f\u7528\u5730\u5716\u64cd\u4f5c'}</button>}<div ref={element} className="route-map" aria-label={'\u7576\u65e5\u884c\u7a0b\u5730\u5716'} /></div>
}
