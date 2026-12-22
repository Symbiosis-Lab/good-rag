var RAG = require('../src/rag-core.jsxinc');
// rough Helvetica-ish widths at 10pt
var cw = {i:2.2,l:2.2,j:2.2,t:2.8,f:2.8,r:3.3,' ':2.8,m:8.3,w:7.2,M:8.3,W:9.4};
function wid(s){var x=0;for(var i=0;i<s.length;i++){var c=s[i];x+= cw[c]!==undefined?cw[c]:(/[A-Z]/.test(c)?6.7:/[0-9]/.test(c)?5.6:/[.,;:'"]/.test(c)?2.8:5.4);}return x;}
var text = process.argv[2] || "On the night of the launch we threw a party for everyone who had helped, and Mr. Smith arrived with 12 boxes of records from the shop on Penn Avenue. It was the first time the whole team had been in one room since the spring, and the music ran until the neighbours complained about the noise.";
var M = +process.argv[3] || 200;
var words = text.split(' ');
var widths = words.map(wid), spaces = words.map(function(_,i){return i<words.length-1?2.8:0;});
var hard = words.map(function(){return false;}), nb = hard.slice();
function show(lines, label){
  console.log('\n'+label);
  lines.forEach(function(l){var s=words.slice(l[0],l[1]).join(' ');var L=wid(s);var bar=Math.round(L/M*60);console.log(('#'.repeat(bar)).padEnd(61)+'| '+s+'  ('+(L/M*100).toFixed(0)+'%)');});
}
// greedy (what InDesign's single-line composer roughly does)
var g=[],a=0;for(var i=1;i<=words.length;i++){ if(wid(words.slice(a,i).join(' '))>M-0.4){g.push([a,i-1]);a=i-1;} } g.push([a,words.length]);
show(g,'GREEDY');
var r = RAG.solve(words,widths,spaces,hard,nb,M,0);
show(r.lines,'AUTO RAG  cost '+r.cost.toFixed(0));
