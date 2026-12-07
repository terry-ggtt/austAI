// All rig landmarks use the original 512px portrait coordinates, with the origin at top left.
attribute vec2 uv;
varying vec2 tex;
uniform vec2 look;
uniform float time, gesture, beat, kind;
float soft(vec2 p,vec2 center,vec2 radius) {
  vec2 v=(p-center)/radius;
  return 1.-smoothstep(.42,1.,length(v));
}
vec2 rotateAround(vec2 p,vec2 pivot,float a) {
  float s=sin(a),c=cos(a);
  return pivot+mat2(c,s,-s,c)*(p-pivot);
}
void main(){
  tex=uv;
  vec2 p=uv*512., q=p;
  float breath=sin(time*1.64), depth=0., head=0.;
  if(kind<.5){
    // Xingnai leans toward her raised palm. Hair and ribbon tips follow more slowly.
    head=(1.-smoothstep(288.,359.,p.y))*(1.-soft(p,vec2(141.,302.),vec2(51.,50.)));
    q=mix(q,rotateAround(p,vec2(249.,319.),-.155*gesture+.012*breath),head);
    float hand=soft(p,vec2(139.,291.),vec2(60.,86.));
    q+=hand*(rotateAround(p,vec2(145.,344.),.12*gesture+.09*beat)-p+vec2(5.,-4.)*gesture);
    float fringe=soft(p,vec2(375.,258.),vec2(62.,94.));
    q+=fringe*vec2(2.*breath+3.*beat,1.2*gesture);
    q.x+=soft(p,vec2(231.,433.),vec2(40.,56.))*(1.6*breath+2.*beat);
    depth=.27+.53*head+.20*hand;
  }else if(kind<1.5){
    // A seated puppy springs up from its hind paws. Ears and tail follow the bounce.
    head=1.-smoothstep(295.,351.,p.y);
    float hop=gesture*.48+abs(beat)*.52;
    q.y-=15.*hop;
    q.x+=(p.x-254.)*.028*beat;
    q.y+=(p.y-467.)*.019*beat;
    float tail=soft(p,vec2(421.,332.),vec2(67.,106.));
    q+=tail*(rotateAround(p,vec2(371.,414.),.22*beat+.021*breath)-p);
    q.x+=soft(p,vec2(282.,55.),vec2(55.,78.))*5.*beat;
    depth=.25+.50*head-.17*tail;
  }else if(kind<2.5){
    // The core lags the rim, preserving the painted ring crossings.
    float core=soft(p,vec2(257.,277.),vec2(207.,198.));
    q=rotateAround(p,vec2(257.,277.),(.025*breath+.24*gesture)*(1.-.77*core));
    q.x+=core*(2.*breath+4.*beat);
    depth=.18+.75*core;
  }else if(kind<3.5){
    head=1.-smoothstep(329.,382.,p.y);
    float hand=soft(p,vec2(424.,326.),vec2(75.,83.));
    q=mix(q,rotateAround(p,vec2(260.,351.),.072*gesture),head*(1.-hand));
    // Raise the wrist towards the visor, hold, then release.
    float salute=smoothstep(.08,.68,gesture);
    q+=hand*(rotateAround(p,vec2(372.,381.),-.24*salute)-p+vec2(-9.,-12.)*salute);
    q.x+=soft(p,vec2(210.,65.),vec2(42.,54.))*(2.*breath-4.*beat);
    depth=.23+.52*head+.23*hand;
  }else if(kind<4.5){
    // A short, vertical nod; the glasses stay aligned with the face.
    head=1.-smoothstep(256.,323.,p.y);
    float nod=.80*gesture+.20*beat;
    q.y+=head*(15.+(175.-p.y)*.043)*nod;
    depth=.25+.53*head;
  }else{
    // Bring the visible notebook forward; taper the lift into the jacket sleeve.
    float notebook=smoothstep(317.,357.,p.x)*smoothstep(410.,463.,p.y);
    float sleeve=soft(p,vec2(344.,412.),vec2(61.,96.));
    q+=notebook*(rotateAround(p,vec2(355.,483.),-.084*gesture)-p+vec2(-6.,-19.)*gesture);
    q.y-=sleeve*5.*gesture;
    head=1.-smoothstep(265.,341.,p.y);
    q.x+=head*3.*gesture;
    depth=.24+.44*head+.54*notebook;
  }
  q+=look*(depth-.28)*21.;
  q.y-=(1.-smoothstep(270.,505.,p.y))*2.4*breath;
  vec2 clip=(q/512.*2.-1.)*.96;
  gl_Position=vec4(clip.x,-clip.y,0.,1.);
}

