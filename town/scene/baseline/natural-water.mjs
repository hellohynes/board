// Channel widths and bank attributes are constructed on the isotropic ground plane.
const clamp = x => Math.max(0, Math.min(1, x));
export function curve(nodes, closed = false, spacing = 3) {
  const at = i => nodes[closed ? (i+nodes.length)%nodes.length : Math.max(0,Math.min(nodes.length-1,i))];
  const result=[];
  for(let i=0;i<nodes.length-(closed?0:1);i++){
    const [a,b,c,d]=[-1,0,1,2].map(k=>at(i+k));
    const count=Math.max(2,Math.ceil(Math.hypot(c[0]-b[0],c[1]-b[1])/spacing));
    for(let j=0;j<count;j++){const t=j/count;
      result.push(b.map((v,k)=>.5*(2*v+(-a[k]+c[k])*t+(2*a[k]-5*v+4*c[k]-d[k])*t*t+(-a[k]+3*v-3*c[k]+d[k])*t*t*t)));
    }
  }
  if(!closed)result.push(nodes.at(-1));
  return result;
}

export function buildChannel(nodes, {straightHalfWidth, bendGain}) {
  const line=curve(nodes,false,2),banks=[[],[]],sections=[];
  for(let i=0;i<line.length;i++){
    const p=line[i],a=line[Math.max(0,i-5)],b=line[Math.min(line.length-1,i+5)];
    const ab=Math.hypot(b[0]-a[0],b[1]-a[1]),ap=Math.hypot(p[0]-a[0],p[1]-a[1]),pb=Math.hypot(b[0]-p[0],b[1]-p[1]);
    const tx=(b[0]-a[0])/ab,ty=(b[1]-a[1])/ab;
    const curvature=ap*pb>0?2*((p[0]-a[0])*(b[1]-p[1])-(p[1]-a[1])*(b[0]-p[0]))/(ap*pb*ab):0;
    sections.push({x:p[0],y:p[1],tx,ty,curvature});
  }
  for(let i=0;i<sections.length;i++){
    const s=sections[i];let weighted=0,total=0;
    for(let j=Math.max(0,i-7);j<=Math.min(sections.length-1,i+7);j++){
      const w=8-Math.abs(i-j);weighted+=sections[j].curvature*w;total+=w;
    }
    s.turn=Math.tanh(42*weighted/total);
    s.bend=clamp(Math.abs(s.turn));s.halfWidth=straightHalfWidth+bendGain*s.bend;
    for(const [index,sign] of [-1,1].entries()){
      const offset=sign*s.halfWidth;
      banks[index].push([s.x-s.ty*offset,s.y+s.tx*offset]);
    }
  }
  return {line,banks,sections};
}
// Positive inner means the queried bank lies toward the bend's center of curvature.
export function bankCharacter(section,x,y) {
  const side=Math.sign((x-section.x)*-section.ty+(y-section.y)*section.tx);
  const inner=side*section.turn;
  return {inner, shelf:5.8+14*Math.max(0,inner)-4.3*Math.max(0,-inner),
    exposed:Math.max(0,-inner),bar:Math.max(0,inner)};
}

// Stitch two open shoreline arcs to the channel mouths. Ring order follows the
// inlet into the basin and then follows the outlet downstream. Do not cap the
// mouths: a cap would shade a false shoreline through the flowing water.
export function connectedLake(inlet, outlet, upperShore, lowerShore, islands = []) {
  const [east,west]=inlet.banks,[upper,lower]=outlet.banks;
  const top=curve([east.at(-1),...upperShore,upper[0]]);
  const bottom=curve([lower[0],...lowerShore,west.at(-1)]);
  const outer=[...east,...top.slice(1,-1),...upper,...lower.toReversed(),
    ...bottom.slice(1,-1),...west.toReversed()];
  return [outer,...islands.map(ring=>curve(ring,true,1.3))];
}
