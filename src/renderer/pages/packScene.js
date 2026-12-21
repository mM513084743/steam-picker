import * as T from 'three';
export function createPack(canvas, overlay, skin) {
  const pi = Math.PI,
    tau = 2 * pi,
    { sin, cos, pow, sqrt, exp, min, max, abs } = Math;
  const clamp = (x) => min(1, max(0, x)),
    ramp = (x, a, b) => clamp((x - a) / (b - a)),
    ss = (x) => x * x * (3 - 2 * x),
    S = (x, a, b) => ss(ramp(x, a, b)),
    mix = (a, b, k) => a + (b - a) * k,
    out = (x) => 1 - (1 - x) ** 3;
  let seed = 98;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function can(w, h) {
    const a = document.createElement('canvas');
    a.width = w;
    a.height = h;
    return a.getContext('2d');
  }
  const grad = (p, x1, y1, x2, y2, ...c) => stops(p.createLinearGradient(x1, y1, x2, y2), c);
  function stops(g, c) {
    c.forEach((v, i) => g.addColorStop(i / (c.length - 1), v));
    return g;
  }
  function rect(p, x, y, w, h, c, r = 0) {
    p.fillStyle = c;
    if (r) {
      p.beginPath();
      p.roundRect(x, y, w, h, r);
      p.fill();
    } else p.fillRect(x, y, w, h);
  }
  function circle(p, x, y, r, c, w = 0, start = 0, end = tau) {
    if (r <= 0) return;
    p.beginPath();
    p.arc(x, y, r, start, end);
    if (w) {
      p.lineWidth = w;
      p.strokeStyle = c;
      p.stroke();
    } else {
      p.fillStyle = c;
      p.fill();
    }
  }
  function line(p, x, y, a, b, c, w = 1) {
    p.beginPath();
    p.moveTo(x, y);
    p.lineTo(a, b);
    p.strokeStyle = c;
    p.lineWidth = w;
    p.stroke();
  }
  function glow(p, x, y, r, color, opacity = 1, sy = 1) {
    if (r <= 0 || opacity <= 0) return;
    p.save();
    p.translate(x, y);
    p.scale(1, sy);
    p.globalAlpha *= clamp(opacity);
    let g = p.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, color);
    g.addColorStop(0.24, color + '89');
    g.addColorStop(0.58, color + '29');
    g.addColorStop(1, color + '00');
    rect(p, -r, -r, 2 * r, 2 * r, g);
    p.restore();
  }
  function star(p, x, y, r, col = '#ffebac', a = 1) {
    if (r < 0.2 || a <= 0) return;
    p.save();
    p.globalAlpha *= clamp(a);
    p.translate(x, y);
    p.beginPath();
    p.moveTo(0, -r * 1.3);
    for (let j = 0; j < 4; j++) {
      p.quadraticCurveTo(0, 0, r * 1.3, 0);
      p.rotate(pi / 2);
    }
    p.fillStyle = col;
    p.fill();
    p.restore();
  }
  function txt(p, str, x, y, size, color, font = 'Georgia', weight = 500, spacing = 0) {
    p.save();
    p.font = weight + ' ' + size + 'px ' + font;
    p.fillStyle = color;
    p.textAlign = 'center';
    p.textBaseline = 'middle';
    p.letterSpacing = spacing + 'px';
    p.fillText(str, x + spacing / 2, y);
    p.restore();
  }
  function pine(p, x, y, h, c) {
    p.save();
    p.translate(x, y);
    p.fillStyle = c;
    p.beginPath();
    for (let i = 0; i < 10; i++) {
      const u = i * 0.098,
        dy = h * (-1 + u),
        r = h * (0.025 + 0.118 * u) * (0.8 + 0.36 * rand());
      p.moveTo(0, dy - h * 0.07);
      p.lineTo(-r, dy + h * 0.15);
      p.lineTo(-r * 0.51, dy + h * 0.13);
      p.lineTo(-r * 0.75, dy + h * 0.175);
      p.lineTo(0, dy + h * 0.139);
      p.lineTo(r * 0.94, dy + h * 0.185);
      p.lineTo(r * 0.63, dy + h * 0.125);
      p.lineTo(r, dy + h * 0.144);
      p.closePath();
    }
    p.fill();
    rect(p, -h * 0.022, -h * 0.2, h * 0.044, h * 0.25, c);
    p.restore();
  }
  function grain(p, w, h, n) {
    for (let i = 0; i < n; i++) {
      let x = rand() * w,
        y = rand() * h;
      rect(p, x, y, rand() * 1.9 + 1, 1, rand() < 0.5 ? '#ffffff0b' : '#00000019');
    }
  }
  function mapTex(p) {
    let a = new T.CanvasTexture(p.canvas);
    a.colorSpace = T.SRGBColorSpace;
    a.anisotropy = 4;
    tex.push(a);
    return a;
  }
  function gold(p, w) {
    if (ice)
      return grad(p, 0, 0, w, w * 0.35, '#839dff', '#bcffff', '#f4c3ff', '#8cbcff', '#f5f8ff', '#9af4fb');
    return grad(p, 0, 0, w, w * 0.35, '#875124', '#ffe8a8', '#d1903e', '#ffe5aa', '#b66d24', '#fdd596');
  }
  function roses(p, x, y, r, color, N = 8) {
    p.save();
    p.translate(x, y);
    for (let i = 0; i < N; i++) {
      const l = r * (i % 2 ? 0.52 : 1);
      p.rotate(tau / N);
      p.beginPath();
      p.moveTo(0, 0);
      p.lineTo(-0.094 * r, -0.18 * r);
      p.lineTo(0, -l);
      p.lineTo(0.094 * r, -0.18 * r);
      p.fillStyle = color;
      p.fill();
      p.beginPath();
      p.moveTo(0, 0);
      p.lineTo(0.094 * r, -0.18 * r);
      p.lineTo(0, -l);
      p.fillStyle = '#46281096';
      p.fill();
    }
    circle(p, 0, 0, r * 0.1, color);
    p.restore();
  }
  function packetMap() {
    seed = 987;
    const w = 1024,
      h = 1536,
      p = can(w, h),
      g = gold(p, w);
    rect(p, 0, 0, w, h, grad(p, 0, 0, 1000, 0, '#30231f', '#1d1920', '#191923', '#332522'));
    for (let y of [0, h - 96]) {
      rect(p, 0, y, w, 96, g);
      for (let i = 0; i < 96; i += 9) line(p, 0, y + i, w, y + i, '#63341255', 2);
    }
    for (let j = 0; j < 3; j++) {
      p.strokeStyle = g;
      p.lineWidth = j === 0 ? 6 : 2;
      p.strokeRect(52 + 9 * j, 253 + 9 * j, 920 - 18 * j, 1132 - 18 * j);
    }
    for (let i = 0; i < 22; i++) circle(p, 512, 811, 280 + i * 22, '#ffd47712', 2);
    for (let x of [82, 942]) for (let y of [282, 1356]) star(p, x, y, 25, '#ffdf94');
    txt(p, 'S T E A M   P I C K E R', 512, 159, 38, g, 'Arial', 700, 4);
    for (let x of [118, 906]) {
      line(p, x - 62, 157, x + 62, 157, g, 3);
      roses(p, x, 157, 30, '#ffd989');
    }
    const cx = 512,
      cy = 807;
    p.save();
    p.beginPath();
    p.arc(cx, cy, 395, pi, tau);
    p.lineTo(907, 1061);
    p.lineTo(117, 1061);
    p.clip();
    rect(p, 117, 366, 790, 700, grad(p, 0, 401, 0, 1059, '#0e1725', '#503538', '#c77338', '#5c2c20'));
    for (let j = 0; j < 185; j++) {
      let a = (j * tau) / 185;
      line(
        p,
        cx + 246 * cos(a),
        cy + 246 * sin(a),
        cx + 431 * cos(a),
        cy + 431 * sin(a),
        '#ffc86b99',
        j % 3 ? 1 : 3,
      );
    }
    circle(p, cx, cy, 237, '#ffcf75', 4);
    circle(p, cx, cy, 212, grad(p, 0, 588, 0, 946, '#fff0b2', '#ffb148', '#b54d27'));
    for (let j = 0; j < 45; j++) line(p, 270, 697 + j * 6, 755, 697 + j * 6, '#fbd5704d', 1.5);
    for (let j = 0; j < 3; j++) {
      const edge = 795 + j * 78;
      p.beginPath();
      p.moveTo(65, 1090);
      for (let x = 60; x < 960; x += 3) {
        const y = edge - abs(x - 490) * 0.36 + sin(x * 0.029 + 3 * j) * 34 + cos(x * 0.093) * 7 + rand() * 12;
        p.lineTo(x, y);
      }
      p.lineTo(960, 1100);
      p.closePath();
      p.fillStyle = ['#b3592c', '#74382b', '#35232a'][j];
      p.fill();
      p.strokeStyle = '#ffc652';
      p.lineWidth = 3;
      p.stroke();
    }
    p.beginPath();
    p.moveTo(528, 909);
    p.bezierCurveTo(339, 980, 775, 956, 410, 1065);
    p.lineTo(595, 1065);
    p.bezierCurveTo(701, 951, 405, 976, 528, 909);
    p.fillStyle = g;
    p.fill();
    for (let i = 0; i < 225; i++) {
      const x = rand() * 1024,
        d = abs(x - 512) / 512;
      pine(p, x, 1100, (65 + rand() * 390) * d, '#14151c');
    }
    p.restore();
    for (let r of [396, 408]) {
      circle(p, 512, 807, r, g, r === 396 ? 6 : 2, pi, tau);
      for (let i of [-1, 1]) line(p, 512 + i * r, 807, 512 + i * r, 1063, g, 3);
    }
    line(p, 104, 1064, 920, 1064, g, 4);
    for (let j = 0; j < 95; j++) {
      let x = 110 + rand() * 802,
        y = 318 + rand() * 180;
      if (abs(x - 512) > 200 && abs(x - 512) > y - 248) star(p, x, y, rand() * 9 + 2, '#ffda8b', 0.8);
    }
    roses(p, 512, 373, 75, g);
    for (let x of [262, 762]) {
      line(p, x - 129, 363, x + 129, 363, g, 2);
      star(p, x, 363, 16, '#ffe4ae');
    }
    txt(p, ice ? '棱镜极光' : '暮色森林', 512, 1186, 108, g, '"Microsoft YaHei UI",sans-serif', 700, 24);
    txt(p, ice ? 'AURORA' : 'DUSK   EDITION', 512, 1293, 34, '#f8c574', 'Georgia', 500, 13);
    for (let x of [165, 859]) {
      line(p, x - 66, 1293, x + 66, 1293, g, 2);
      star(p, x, 1293, 13, '#ffde8d');
    }
    p.setLineDash([18, 14]);
    line(p, 0, 210, 1024, 210, '#ffe3a2', 4);
    p.setLineDash([]);
    for (let x of [35, 989]) {
      p.fillStyle = '#ffe2a8';
      p.beginPath();
      p.moveTo(x, 187);
      p.lineTo(x + (x < 100 ? 36 : -36), 210);
      p.lineTo(x, 233);
      p.fill();
    }
    if (ice) {
      rect(p, 92, 421, 840, 658, '#0f192b');
      const g = grad(
        p,
        110,
        382,
        837,
        1060,
        '#8e79ff',
        '#a8faff',
        '#ffffff',
        '#f5a5ed',
        '#8c98ff',
        '#76fcef',
      );
      p.save();
      p.translate(512, 749);
      for (let j = 0; j < 88; j++) {
        p.rotate(0.062);
        p.beginPath();
        for (let l = 0; l <= 6; l++)
          p.lineTo((128 + j * 2.15) * cos((l * pi) / 3), (128 + j * 2.15) * sin((l * pi) / 3));
        p.strokeStyle = 'hsla(' + (171 + j * 1.62) + ',100%,80%,.69)';
        p.lineWidth = 1.8;
        p.stroke();
      }
      p.restore();
      roses(p, 512, 750, 188, g);
      circle(p, 512, 750, 314, g, 4);
      for (let i of [-1, 1]) for (let j of [-1, 1]) star(p, 512 + 333 * i, 750 + j * 245, 45, '#cdfcff');
    }
    grain(p, w, h, 135000);
    return mapTex(p);
  }

  // Two continuous-sided pouches meet on an irregular cut. Top strip bends back as the cut travels.
  const pw = 336,
    ph = 504;
  function seam(u) {
    return 0.863 + (0.43 * sin(u * 542) + 0.61 * sin(u * 217) + 0.27 * sin(u * 371) + sin(72 * u)) * 0.0028;
  }
  function foilMaterial(map) {
    return new T.ShaderMaterial({
      uniforms: {
        ice: { value: 0 },
        vanish: { value: 1 },
        art: { value: map },
        time: { value: 0 },
        heat: { value: 0 },
        rip: { value: 0 },
        dir: { value: 1 },
      },
      side: T.DoubleSide,
      transparent: true,
      forceSinglePass: true,
      vertexShader: `varying vec2 vUv;varying vec3 vN,vP;
 void main(){vUv=uv;vec4 p=modelViewMatrix*vec4(position,1.);vP=-p.xyz;vN=normalMatrix*normal;gl_Position=projectionMatrix*p;}`,
      fragmentShader: `uniform sampler2D art;uniform float time,heat,rip,dir,vanish,ice;varying vec2 vUv;varying vec3 vN,vP;
 float sq(float a){return a*a;}
 void main(){
 vec2 uv=vUv;
 vec3 base=texture2D(art,uv).rgb;
 float band=1.-step(.0625,min(uv.y,1.-uv.y));
 float q=abs(uv.x-.5)*2.;
 vec3 n=normalize(vN)*(gl_FrontFacing?1.:-1.);
 n=normalize(n+vec3(.034*cos(uv.x*34.+uv.y*5.)+.25*band*sin(uv.x*540.),.05*sin(uv.y*33.+uv.x*6.),0.));
 vec3 R=reflect(-normalize(vP),n);
 float a=R.x+.32*R.y+.18*sin(time*.92);
 float refl=exp(-sq((a+.49)*6.))+.45*exp(-sq((a-.33)*10.))+.78*exp(-sq((a-.8)*5.));
 float gloss=pow(max(0.,dot(R,normalize(vec3(.2,.44,.91)))),12.);
 float light=.73+max(0.,dot(n,normalize(vec3(-.36,.86,1.))))*.53;
 float m=smoothstep(.045,.54,base.r);
 vec3 col=base*(light+.45*refl)+mix(vec3(.032,.029,.032),vec3(.52,.35,.16),m)*refl+gloss*(.055+.34*m);
 col+=vec3(1.,.72,.36)*(.14+.26*m)*exp(-sq((uv.x+.29*uv.y-mod(time*.31,2.)+.29)*15.));
 col+=vec3(1.,.64,.23)*(smoothstep(.96,1.,q)*.28+.55*band*refl);
 col+=vec3(1.,.46,.06)*heat*exp(-abs(uv.y-.863)*46.)*smoothstep(-.02,.08,rip-(dir>0.?uv.x:1.-uv.x));
 float angle=uv.x*.7+uv.y*.46+R.x*.13+R.y*.08+.115*sin(time*1.13);
 vec3 spectrum=.53+.47*cos(6.283*(angle*2.14+vec3(.0,.65,.32)));
 float sparkle=pow(fract(sin(dot(floor(uv*vec2(298.,446.)),vec2(12.9,41.76)))*4375.8),12.);
 float strip=pow(.5+.5*cos(angle*13.2),5.);
 float film=.21+.53*ice;
 float etched=.58+.42*sin(uv.y*862.+uv.x*372.);
 float edge=smoothstep(.84,.98,q);
 if(ice>.5)col=mix(col,col.bgr,.53);
 col+=spectrum*film*(.22+strip+.24*refl)*(sparkle*.6+etched*.25+edge*.5+m*.85+band*.38);
 col+=sparkle*strip*film*vec3(.85,.92,1.);
 if(!gl_FrontFacing&&rip>.06&&uv.y>.86)col=vec3(.42,.46,.54)+spectrum*.25+refl*.6;
 gl_FragColor=vec4(col,vanish);
 #include <colorspace_fragment>
 }`,
    });
  }
  function pouchPart(top, material) {
    const nx = 126,
      ny = top ? 16 : 56,
      row = nx + 1,
      g = new T.BufferGeometry(),
      arr = [],
      uv = [],
      idx = [],
      basis = [];
    for (let face = 0; face < 2; face++)
      for (let j = 0; j <= ny; j++)
        for (let i = 0; i <= nx; i++) {
          const u = i / nx,
            v = top ? mix(seam(u), 1, j / ny) : mix(0, seam(u), j / ny),
            x = (u - 0.5) * pw,
            d = min(v, 1 - v),
            s = face ? -1 : 1;
          let y = (v - 0.5) * ph + (j === (top ? ny : 0) ? (i % 2) * 1.7 : 0);
          const e = min(u, 1 - u),
            b = S(d, 0.057, 0.215),
            seal = 1 - S(d, 0.048, 0.068);
          let z = pow(max(0.001, sin(pi * u)), 0.44) * (0.65 * pow(sin(pi * v), 0.49) + 0.35) * 33 * b;
          z +=
            0.5 +
            seal * (1.25 + 0.51 * cos(i * 2.95)) +
            (1 - seal) * (0.34 * sin(u * 33 + v * 9) + 0.34 * cos(u * 23 - v * 16));
          z +=
            pow(sin(pi * u), 0.25) *
            (1 - seal) *
            (1.7 * exp(-d * 8) * sin(83 * u + 11 * v) +
              1.95 * exp(-e * 8) * cos(90 * v + u * 13) +
              1.5 * exp(-abs(0.07 - d) * 10) * sin(160 * u + sin(24 * v)));
          z += 0.75 * sin(6 * u + v * 8) + 1.22 * cos(v * 2 + u * 5);
          const a = arr.length / 3;
          arr.push(x, y, s * z);
          basis.push(x, y, s * z);
          uv.push(u, v);
          if (i < nx && j < ny) {
            let b = a + 1,
              c = a + row,
              d = c + 1;
            face ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c);
          }
        }
    const side = row * (ny + 1);
    for (let j = 0; j < ny; j++)
      for (let i of [0, nx]) {
        let a = j * row + i,
          b = a + row;
        idx.push(a, b, a + side, b, b + side, a + side);
      }
    for (let i = 0; i < nx; i++) {
      let a = (top ? ny : 0) * row + i;
      idx.push(a, a + 1, a + side, a + 1, a + side + 1, a + side);
    }
    g.setAttribute('position', new T.Float32BufferAttribute(arr, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    let ob = new T.Mesh(g, material);
    bag.add(ob);
    ob.frustumCulled = false;
    if (top)
      ob.bend = (progress, dir, fly) => {
        let pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          let u = dir > 0 ? uv[i * 2] : 1 - uv[i * 2],
            f = max(0, progress - u),
            bend = S(f, 0, 0.4),
            x = basis[i * 3],
            y = basis[i * 3 + 1],
            z = basis[i * 3 + 2],
            dy = y - ph * 0.363,
            rot = bend * (1.18 + 1.46 * sin(f * 4.1)) + fly * 2.3;
          pos.setXYZ(
            i,
            x + dir * max(0, f - 0.04) ** 1.5 * 21,
            ph * 0.363 + dy * cos(rot) - z * sin(rot) + bend * 37 + f * 54,
            z * cos(rot) + dy * sin(rot) + bend * 10 + 18 * f * f,
          );
        }
        pos.needsUpdate = true;
        g.computeVertexNormals();
      };
    return ob;
  }
  function initPacket() {
    bag = new T.Group();
    scene.add(bag);
    foil = foilMaterial(packetMap());
    sleeve = pouchPart(false, foil);
    lid = pouchPart(true, foil);
  }
  function proj(ob, x, y, z = 0) {
    ob.updateWorldMatrix(true, false);
    const pos = new T.Vector3(x, y, z).applyMatrix4(ob.matrixWorld).project(cam);
    return [pos.x * W * 0.5, -pos.y * 450];
  }
  function packet(t, time, f) {
    const shake = clamp((peeking - time) / 0.91);
    let a = tear;
    if (t < 0) {
      const target = drag ? drag.progress : 0;
      for (let z = 0; z < 8; z++) {
        speed += (((target - tear) * 1230 - speed * 49) * dt) / 8;
        tear = clamp(tear + (speed * dt) / 8);
      }
      a = tear;
    }
    if (t >= 0) a = mix(startAt, 1, out(clamp(t / 0.42)));
    let fly = t > 0 ? ramp(t, 0.335, 0.93) : 0,
      down = t >= 0 ? S(t, 0.44, 1.06) : 0;
    const pose = 1 - S(a, 0, 0.9);
    const k = min(1, W / 555);
    bag.visible = t < 1.06;
    bag.position.set(3 * sin(time * 0.8), 26 + sin(time * 1.35) * 5 - 4 * a, 0);
    bag.rotation.set(
      -0.035 + 0.245 * ptr.y * pose,
      (sin(time * 0.94) * 0.15 + ptr.x * 0.47 - 0.09) * pose - 0.065,
      -0.054 + 0.045 * sin(0.72 * time) - dir * 0.074 * a,
    );
    bag.rotation.z += 0.15 * sin(shake * 25) * shake;
    bag.position.x += 38 * shake * sin(25 * shake);
    bag.scale.setScalar(k);
    const uniforms = foil.uniforms;
    uniforms.ice.value = ice ? 1 : 0;
    uniforms.vanish.value = 1 - S(t, 0.55, 0.89);
    uniforms.time.value = time;
    uniforms.rip.value = a;
    uniforms.dir.value = dir;
    uniforms.heat.value = a * 4;
    if (lid.last !== a + fly) {
      lid.bend(a, dir, fly);
      lid.last = a + fly;
    }
    lid.position.set(dir * fly * 661, fly * (321 - fly * 128), fly * 70);
    lid.rotation.set(0, fly * 0.7, dir * fly * 1.22);
    lid.visible = fly < 0.96;
    lid.scale.setScalar(1 - S(fly, 0.43, 0.97));
    sleeve.position.set(0, -down * 224, 0);
    sleeve.rotation.z = -down * 0.16 * dir;
    sleeve.scale.setScalar(1 - down * 0.52);
    if (t > 1.06) return;
    if (t >= 0.22 && t < 1.36) {
      const r = ramp(t, 0.22, 1.36);
      f.save();
      f.translate(0, -154);
      for (let n = 0; n < 32; n++) {
        let phase = (r + 0.001) ** 0.78,
          len = (260 + 370 * random[n]) * phase,
          angle = (n * tau) / 32 + sin(n) * 0.1;
        const col = ice ? 'hsl(' + n * 11 + ',98%,71%)' : 'hsl(' + (22 + random[n] * 45) + ',96%,70%)';
        f.save();
        f.rotate(angle);
        f.globalAlpha = 0.62 * (1 - r) ** 2;
        f.fillStyle = grad(f, 0, 0, len, 0, '#ffffffaa', col, '#ffffff00');
        f.beginPath();
        f.moveTo(0, 0);
        f.lineTo(len, -6 - 13 * random[n]);
        f.lineTo(len, 6 + 13 * random[n]);
        f.fill();
        f.translate(len, 0);
        f.rotate(3 * r + n);
        rect(f, -5, -2, 9, 5, col);
        f.restore();
      }
      f.restore();
    }
    const L = proj(bag, -pw / 2, ph * 0.363),
      R = proj(bag, pw / 2, ph * 0.363),
      d = dir === 1 ? a : 1 - a;
    const u = dir === 1 ? L : R,
      hit = proj(bag, (d - 0.5) * pw, ph * 0.363, 19 * sin(pi * d));
    if (shake > 0) {
      glow(f, 0, L[1], 260, ice ? '#73eaff' : '#ff9c25', shake, 0.21);
      for (let i = 0; i < 21; i++)
        star(
          f,
          (random[i] - 0.5) * 350,
          L[1] - ((random[i + 7] + time * 1.38) % 1) * 105,
          5 * shake,
          '#fff3dd',
        );
    }
    const x = hit[0],
      y = hit[1],
      power = clamp(a * 2.1) * (1 - S(t, 0.42, 0.93));
    glow(under, 0, -34, 470 * k, ice ? '#71bfff' : '#ff8e21', 0.34 + power * 0.6, 1);
    if (a < 0.006) {
      const m = (time * 0.52) % 1,
        s = proj(bag, (m - 0.5) * pw, ph * 0.363, 18 * sin(pi * m));
      glow(f, ...s, 32, '#ffa72e', 0.7);
      star(f, ...s, 9, '#fffbd0');
    } else if (power > 0) {
      f.save();
      f.globalAlpha = power;
      f.shadowColor = '#ff9c22';
      f.shadowBlur = 19;
      line(f, ...u, x, y, '#ff9a1b', 9);
      line(f, ...u, x, y, '#fff5b1', 3);
      f.restore();
      if (t < 0.41) {
        let x0 = dir > 0 ? -1 : 1;
        const steps = 40;
        for (let j = 0; j < steps; j++) {
          let q = j / steps,
            w = x0 * 0.5 + dir * a * q;
          let [gx, gy] = proj(bag, pw * w, ph * 0.363, 19 * cos(w * pi));
          let h = (1 - q) ** 0.7 * a * 48 * k;
          let stripe = grad(f, gx, gy - h - 4, gx, gy + 2, '#ff791500', '#ff9b2255', '#fff4a699');
          rect(f, gx - abs(x - u[0]) / steps / 2, gy - h - 4, abs(x - u[0]) / steps + 1, h + 6, stripe);
        }
      }
      glow(f, x, y, 87, ice ? '#38baff' : '#ffaa25', power);
      star(f, x, y, 27, '#fff9da', power);
      glow(f, (x + u[0]) / 2, (y + u[1]) / 2, abs(x - u[0]) * 0.91 + 15, '#ffa43b', power, 0.19);
      for (let j = 0; j < 46; j++) {
        let v = (time * 1.9 + random[j]) % 1;
        circle(
          f,
          x + sin(j * 4.1) * v * 80,
          y - (50 + 60 * random[j]) * v + 36 * v * v,
          (1 - v) * power * 2.7,
          '#ffefb7',
        );
      }
    }
  }

  function burst(x, y, t, c, r) {
    if (t < 0 || t >= 1) return;
    let p = fx,
      e = out(t);
    p.save();
    p.translate(x, y);
    glow(p, 0, 0, r * 1.37, c, (1 - t) ** 3);
    glow(p, 0, 0, r * 2.1, '#fff9cf', 0.95 * (1 - t) ** 4, 0.079);
    p.scale(1, 0.83);
    circle(p, 0, 0, r * e * 0.74, c + '79', (1 - t) ** 2 * 5);
    for (let j = 0; j < 128; j++) {
      let a = j * 2.399,
        d = random[j],
        l = (0.3 + 0.88 * d) * r * e,
        sz = (1 - t) * (1 + 3 * d);
      p.globalAlpha = 1 - t;
      if (j % 3 === 0) star(p, l * cos(a), l * sin(a) + 64 * t * t, sz * 1.6, '#fff4cc');
      else
        line(
          p,
          cos(a) * l,
          sin(a) * l + 64 * t * t,
          cos(a) * (l - sz * 8),
          sin(a) * (l - sz * 8) + 64 * t * t,
          c,
          sz * 0.65,
        );
    }
    p.restore();
  }

  const ice = skin === 'prism',
    scene = new T.Scene(),
    cam = new T.PerspectiveCamera((2 * Math.atan(450 / 1360) * 180) / pi, 1, 1, 4000);
  const tex = [],
    random = Array.from({ length: 220 }, rand),
    ptr = { x: 0, y: 0 },
    fx = overlay.getContext('2d'),
    under = fx;
  let bag,
    foil,
    sleeve,
    lid,
    W,
    speed = 0,
    tear = 0,
    startAt = 0,
    dir = 1,
    drag = null,
    dt = 0.016,
    peeking = 0;
  cam.position.z = 1360;
  cam.updateMatrixWorld();
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  function dispose() {
    scene.traverse((o) => o.geometry?.dispose());
    tex.forEach((t) => t.dispose());
    foil?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  try {
    initPacket();
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      d = min(devicePixelRatio, 1.5);
    W = (w * 900) / h;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    renderer.setPixelRatio(d);
    renderer.setSize(w, h, false);
    overlay.width = w * d;
    overlay.height = h * d;
    fx.setTransform((h * d) / 900, 0, 0, (h * d) / 900, (w * d) / 2, (h * d) / 2);
    fx.globalCompositeOperation = 'lighter';
    let opened = false;
    return {
      dispose,
      ptr,
      frame(time, delay) {
        const t = time - delay;
        if (t >= 0 && !opened) {
          opened = true;
          startAt = tear;
        }
        fx.clearRect(-W / 2, -450, W, 900);
        packet(t, time, fx);
        burst(0, -110, (t - 0.36) / 0.74, ice ? '#80deff' : '#ffbe57', 415);
        renderer.render(scene, cam);
      },
      pull(progress) {
        if (!opened) drag = { progress: clamp(progress) };
      },
    };
  } catch (e) {
    dispose();
    throw e;
  }
}
