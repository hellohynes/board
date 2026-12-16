import {curve} from '../../outputs/freeform-terrain/natural-water.mjs';
import {streetZ} from './town-layout.mjs';
export const waterLevel=-.34;
export const junction=[6.6,streetZ];
export const routes=[
 {id:'main',name:'Main Street',ends:['West Ridge','Copper Flats'],width:2.9,controls:[[-58,-1],[-41,1.4],[-30,3.8],[-22,5.6],[-15,6.15],[-6,6.10],[1,6.28],junction,[13,6.3],[21,5.0],[29,4.1],[38,6],[58,10]]},
 {id:'cross',name:'Mill Road',ends:['Pine Pass','Silver Creek'],width:2.8,controls:[[19,-58],[12,-40],[9.9,-28],[8.4,-18],[7.9,-7],[6.9,.8],junction,[7.2,10],[7.65,13.25],[8.9,16.2],[12.1,19.5],[18,23],[27,26],[45,38],[60,46]]}
].map(r=>({...r,line:curve(r.controls,false,.52)}));
export {roadPoint} from './road-sample.mjs';
for(const route of routes){let n=0;route.chain=route.line.map((p,i)=>{if(i)n+=Math.hypot(p[0]-route.line[i-1][0],p[1]-route.line[i-1][1]);return n})}
