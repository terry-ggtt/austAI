/** Initialize an offline textured portrait mesh. The host provides a PNG, shader and cast index. */
async function mountPortrait() {
  const canvas=document.querySelector('canvas');
  const gl=canvas.getContext('webgl',{alpha:true,antialias:false,premultipliedAlpha:true,powerPreference:'low-power'});
  if(!gl) throw Error('WebGL unavailable');
  const program=gl.createProgram();
  /** Compile and attach a shader; invalid source triggers the native portrait fallback. */
  function attach(kind,source) {
    const shader=gl.createShader(kind);
    gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error('Shader compile failed');
    gl.attachShader(program,shader);
  }
  attach(gl.VERTEX_SHADER,window.companionOptions.vertex);
  attach(gl.FRAGMENT_SHADER,'precision mediump float;varying vec2 tex;uniform sampler2D art;void main(){gl_FragColor=texture2D(art,tex);}');
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('Shader link failed');
  gl.useProgram(program);
  const points=[], faces=[], divisions=48;
  for(let y=0;y<=divisions;y++) for(let x=0;x<=divisions;x++) {
    points.push(x/divisions,y/divisions);
    if(x===divisions || y===divisions) continue;
    const a=y*(divisions+1)+x, b=a+divisions+1;
    faces.push(a,a+1,b,b,a+1,b+1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STATIC_DRAW);
  const uv=gl.getAttribLocation(program,'uv');
  gl.enableVertexAttribArray(uv);gl.vertexAttribPointer(uv,2,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(faces),gl.STATIC_DRAW);
  const art=document.querySelector('img');
  await art.decode();
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,art);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  const loc=Object.fromEntries(['time','gesture','beat','look','kind'].map(k=>[k,gl.getUniformLocation(program,k)]));
  gl.uniform1f(loc.kind,window.companionOptions.kind);
  // Each pair gives the greeting duration in seconds and the number of secondary beats.
  const [duration,beats]=[[2.25,1],[1.45,3],[2.8,1],[1.55,1],[1.6,2],[2.4,1]][window.companionOptions.kind];

  let frame=0, motion=false, previous=0, elapsed=0, start=-10, next=16;
  let x=0,y=0, aimX=0,aimY=0,drag=null;
  /** Render the original art using the current pose, smooth envelope and depth-dependent parallax. */
  function draw() {
    const dpr=Math.min(devicePixelRatio,2), w=Math.round(innerWidth*dpr), h=Math.round(innerHeight*dpr);
    if(canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
    gl.viewport(0,0,w,h);
    const progress=Math.max(0,Math.min(1,(elapsed-start)/duration));
    const envelope=progress===1?0:Math.sin(Math.PI*progress)**2;
    gl.uniform1f(loc.time,elapsed);
    gl.uniform1f(loc.gesture,envelope);
    gl.uniform1f(loc.beat,envelope*Math.sin(progress*Math.PI*2*beats));
    gl.uniform2f(loc.look,x,y);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES,faces.length,gl.UNSIGNED_SHORT,0);
  }
  /** Play the selected greeting and postpone the next spontaneous gesture by 16–30 seconds. */
  function react() {
    if(!motion) return;
    start=elapsed; next=elapsed+16+Math.random()*14;
  }
  /** Advance the foreground portrait at most 30 fps. @param {number} now Monotonic frame time. */
  function tick(now) {
    if(!motion) return;
    if(now-previous>=32) {
      elapsed+=Math.min(.08,(now-previous)/1000); previous=now;
      if(elapsed>=next && !drag) react();
      x+=(aimX-x)*.25; y+=(aimY-y)*.25;
      draw();
    }
    frame=requestAnimationFrame(tick);
  }
  /** Start or pause the rig. Pausing restores the original rest pose. */
  function setMotion(enabled) {
    cancelAnimationFrame(frame); motion=enabled;
    if(enabled) { previous=performance.now();frame=requestAnimationFrame(tick); }
    else { elapsed=0;start=-10;next=16;x=y=aimX=aimY=0;drag=null;draw(); }
  }
  canvas.onpointerdown=e=>{drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);};
  canvas.onpointermove=e=>{
    if(!drag || drag.id!==e.pointerId) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.hypot(dx,dy)>5) drag.moved=true;
    if(motion && drag.moved) {
      aimX=Math.max(-1,Math.min(1,dx/(innerWidth*.33)));
      aimY=Math.max(-1,Math.min(1,dy/(innerHeight*.33)));
    }
  };
  canvas.onpointerup=e=>{
    if(drag?.id===e.pointerId && !drag.moved) {react();window.ReactNativeWebView?.postMessage('tap');}
    drag=null;aimX=aimY=0;
  };
  canvas.onpointercancel=()=>{drag=null;aimX=aimY=0;};
  canvas.addEventListener('webglcontextlost',()=>{cancelAnimationFrame(frame);motion=false;window.ReactNativeWebView?.postMessage('failed');});
  window.companionStage={setMotion,react};
  window.addEventListener('resize',draw);
  draw();window.ReactNativeWebView?.postMessage('ready');
}
mountPortrait().catch(()=>window.ReactNativeWebView?.postMessage('failed'));

