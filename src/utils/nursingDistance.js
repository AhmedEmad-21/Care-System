const distanceBetweenMeters = (a, b) => {
 const [x,y] = a.coordinates, [u,v] = b.coordinates;
 const rad = d => d * Math.PI / 180;
 const h = Math.sin(rad(v-y)/2)**2 + Math.cos(rad(y))*Math.cos(rad(v))*Math.sin(rad(u-x)/2)**2;
 return Math.round(6371000*2*Math.atan2(Math.sqrt(h), Math.sqrt(1-h)));
};
module.exports = { distanceBetweenMeters };
