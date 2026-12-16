// All shop fronts open toward +Z, on the far side of the east–west street.
export const shops=[
 {id:'land-office',x:-17.4,z:-4.35,w:4.6,d:4.0,h:3.0,parapet:.92,tone:0xb0a899,roof:0x626760},
 {id:'telegraph-office',x:-11.7,z:-4.45,w:4.2,d:4.2,h:4.45,parapet:.48,tone:0x898d86,roof:0x515958},
 {id:'assay-office',x:2.85,z:-4.35,w:4.4,d:4.0,h:3.2,parapet:.70,tone:0xaaa79f,roof:0x636661}
];
export const worldSize=88, groundSamples=513;
export const farCurb=-.55, nearCurb=12.95, streetZ=(farCurb+nearCurb)/2, streetWidth=nearCurb-farCurb, foundryZ=-4.36, boulevardLeft=-20.0, boulevardRight=5.55;
export function shopDistance(x,z,s){return Math.hypot(Math.max(0,Math.abs(x-s.x)-s.w/2),Math.max(0,Math.abs(z-s.z)-s.d/2))}
