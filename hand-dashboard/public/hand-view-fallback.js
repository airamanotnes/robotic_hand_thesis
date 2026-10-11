/* Dependency-free hand renderer. Live mode uses LeapC joints; manual mode uses a curl rig. */
(() => {
  const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  const clamp = x => Math.max(0, Math.min(100, Number(x) || 0));
  const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const mean = points => points[0].map((_, i) => points.reduce((s, p) => s + p[i], 0) / points.length);

  function manualPose(curl) {
    const bases = [[-36, -12, 0], [-28, 34, 0], [-3, 40, 0], [23, 34, 0], [43, 22, 0]];
    const lengths = [[28, 24, 22], [42, 27, 22], [47, 31, 24], [43, 28, 22], [32, 23, 18]];
    const widths = [20, 17, 18, 17, 14];
    const fingers = names.map((name, i) => {
      const c = clamp(curl[name]) / 100;
      const root = i === 0 ? [-20, -35, 0] : [bases[i][0] * 0.55, -35, 0];
      const points = [root, bases[i].slice()];
      let p = points[1];
      lengths[i].forEach((length, j) => {
        const bend = c * [0.60, 1.65, 2.75][j];
        const spread = i === 0 ? -0.85 + c * 1.5 : [-0.08, -0.08, 0, 0.08, 0.20][i];
        p = add(p, [Math.sin(spread) * Math.cos(bend) * length,
          Math.cos(spread) * Math.cos(bend) * length, Math.sin(bend) * length]);
        points.push(p);
      });
      return { name, points, widths: [widths[i], widths[i], widths[i] * .88, widths[i] * .76] };
    });
    return { palm: [0, 0, 0], wrist: [0, -65, 0], fingers };
  }

  function trackedPose(frame) {
    const origin = frame.palm;
    // Tabletop view: Leap X is horizontal; -Z points towards the fingers; Y is depth.
    const convert = p => [p[0] - origin[0], -(p[2] - origin[2]), p[1] - origin[1]];
    return { palm: [0, 0, 0], wrist: convert(frame.wrist), fingers: frame.fingers.map(f => ({
      name: f.name, points: f.points.map(convert), widths: f.widths.slice()
    })) };
  }

  function hull(points) {
    const p = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (a, b, c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
    const half = list => { const out = []; for (const q of list) {
      while (out.length > 1 && cross(out.at(-2), out.at(-1), q) <= 0) out.pop();
      out.push(q);
    } return out; };
    const lower = half(p), upper = half(p.slice().reverse());
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }

  class HandView {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.pose = manualPose({}); this.target = this.pose; this.live = false; this.missing = false;
      this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.lastTime = performance.now();
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas); this.resize();
      this.tick = this.tick.bind(this); this.animationId = requestAnimationFrame(this.tick);
    }
    resize() {
      const r = this.canvas.getBoundingClientRect();
      this.width = Math.max(1, r.width); this.height = Math.max(1, r.height);
      const dpr = Math.min(devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this.width * dpr); this.canvas.height = Math.round(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    setCurl(values) {
      this.live = false; this.missing = false; this.target = manualPose(values);
      this.canvas.setAttribute('aria-label', 'Animated right hand. ' + names.map(n => `${n} ${clamp(values[n])}%`).join(', '));
    }
    setTracked(frame) {
      this.live = true; this.missing = false; this.target = trackedPose(frame);
      this.canvas.setAttribute('aria-label', 'Live right hand from Leap Motion joint tracking');
    }
    clearTracking() {
      this.live = true; this.missing = true;
      this.canvas.setAttribute('aria-label', 'No current right-hand tracking data');
    }
    tick(time) {
      const dt = Math.min(time - this.lastTime, 100); this.lastTime = time;
      const t = this.reduceMotion ? 1 : 1 - Math.exp(-dt / (this.live ? 35 : 80));
      this.pose = { palm: mix(this.pose.palm, this.target.palm, t), wrist: mix(this.pose.wrist, this.target.wrist, t),
        fingers: this.pose.fingers.map((f, i) => ({ name: f.name,
          points: f.points.map((p, j) => mix(p, this.target.fingers[i].points[j], t)),
          widths: mix(f.widths, this.target.fingers[i].widths, t) })) };
      this.draw(); this.animationId = requestAnimationFrame(this.tick);
    }
    project(p) {
      const yaw = -0.10, tilt = -0.24;
      const x = p[0]*Math.cos(yaw)+p[2]*Math.sin(yaw);
      const z = -p[0]*Math.sin(yaw)+p[2]*Math.cos(yaw);
      const y = p[1]*Math.cos(tilt)-z*Math.sin(tilt);
      const depth = p[1]*Math.sin(tilt)+z*Math.cos(tilt);
      return { x: this.width/2+x*this.scale, y: this.height*.66-y*this.scale, z: depth };
    }
    draw() {
      const ctx = this.ctx, w = this.width, h = this.height;
      this.scale = Math.min(w / 225, h / 260);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#9fb1c0'; ctx.globalAlpha = .12;
      for (let x=20; x<w; x+=28) for (let y=18; y<h; y+=28) { ctx.beginPath();ctx.arc(x,y,.7,0,Math.PI*2);ctx.fill(); }
      ctx.globalAlpha = 1;
      const shadow = ctx.createRadialGradient(w/2,h*.9,0,w/2,h*.9,w*.3);
      shadow.addColorStop(0,'rgba(65,178,233,.12)');shadow.addColorStop(1,'rgba(65,178,233,0)');
      ctx.fillStyle=shadow;ctx.fillRect(0,h*.75,w,h*.25);
      ctx.save(); if (this.missing) ctx.globalAlpha = .13;
      const fingers = this.pose.fingers;
      const palmPoints = fingers.flatMap(f => [f.points[0], f.points[1]]);
      const wrist = this.pose.wrist;
      // Wrist cuff follows the real wrist direction, with a fixed short visual extension.
      const side = [fingers[4].points[1][0]-fingers[1].points[1][0],
        fingers[4].points[1][1]-fingers[1].points[1][1],fingers[4].points[1][2]-fingers[1].points[1][2]];
      const sideNorm = Math.hypot(...side) || 1;
      const cuffA = add(wrist, side.map(v=>-v/sideNorm*25));
      const cuffB = add(wrist, side.map(v=> v/sideNorm*25));
      const objects = [{kind:'palm',points:palmPoints.concat([cuffA,cuffB]),z:this.project(mean(palmPoints)).z}];
      for (const f of fingers) {
        for(let j=1;j<4;j++) objects.push({kind:'bone',a:f.points[j],b:f.points[j+1],width:f.widths[j],z:this.project(mean([f.points[j],f.points[j+1]])).z});
        for(let j=1;j<4;j++) objects.push({kind:'joint',p:f.points[j],radius:f.widths[j]*.28,z:this.project(f.points[j]).z+.01});
      }
      objects.sort((a,b)=>a.z-b.z);
      for(const o of objects) {
        if(o.kind==='palm') {
          const p=hull(o.points.map(v=>this.project(v)));
          const gradient=ctx.createLinearGradient(w*.35,h*.65,w*.65,h*.45);
          gradient.addColorStop(0,'#10394e');gradient.addColorStop(.5,'#327997');gradient.addColorStop(1,'#8ccfe5');
          ctx.beginPath();p.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));ctx.closePath();
          ctx.fillStyle=gradient;ctx.fill();ctx.lineWidth=1.4;ctx.strokeStyle='#73b2cd';ctx.stroke();
          const centre=this.project(this.pose.palm);
          ctx.strokeStyle='rgba(207,236,246,.3)';ctx.lineWidth=1;
          for(const f of fingers.slice(1)){const q=this.project(f.points[1]);ctx.beginPath();ctx.moveTo(centre.x,centre.y+15*this.scale);ctx.lineTo(q.x,q.y);ctx.stroke();}
        } else if(o.kind==='bone') {
          const a=this.project(o.a),b=this.project(o.b),width=Math.max(3,o.width*this.scale);
          ctx.lineCap='round';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
          ctx.lineWidth=width+2;ctx.strokeStyle='#102f42';ctx.stroke();
          const gradient=ctx.createLinearGradient(a.x-width/2,a.y,b.x+width/2,b.y+1);
          gradient.addColorStop(0,'#357b9c');gradient.addColorStop(.48,'#a8dcec');gradient.addColorStop(1,'#4989a7');
          ctx.lineWidth=width;ctx.strokeStyle=gradient;ctx.stroke();
          ctx.beginPath();ctx.moveTo(a.x-width*.14,a.y);ctx.lineTo(b.x-width*.14,b.y);
          ctx.lineWidth=Math.max(1,width*.1);ctx.strokeStyle='rgba(232,249,255,.5)';ctx.stroke();
        } else {
          const p=this.project(o.p),r=Math.max(2,o.radius*this.scale);
          ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fillStyle='#163b50';ctx.fill();
          ctx.lineWidth=1.2;ctx.strokeStyle='#93d2e8';ctx.stroke();
          ctx.beginPath();ctx.arc(p.x-.6,p.y-.6,r*.35,0,Math.PI*2);ctx.fillStyle='#c1e9f6';ctx.fill();
        }
      }
      const a=this.project(cuffA),b=this.project(cuffB);
      ctx.lineCap='round';ctx.lineWidth=12*this.scale;ctx.strokeStyle='#224f69';
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
      ctx.lineWidth=2;ctx.strokeStyle='#69bada';ctx.stroke();
      ctx.restore();
      if(this.missing) {
        ctx.fillStyle='#d7e4ed';ctx.font='500 17px Arial';ctx.textAlign='center';ctx.fillText('Waiting for your right hand',w/2,h*.47);
        ctx.fillStyle='#95a7b5';ctx.font='13px Arial';ctx.fillText('Place it above the Leap Motion sensor',w/2,h*.47+25);
      }
    }
    destroy() { cancelAnimationFrame(this.animationId); this.resizeObserver.disconnect(); }
  }
  window.HandViewFallback = HandView;
})();
