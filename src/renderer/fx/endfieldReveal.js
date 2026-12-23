/**
 * Endfield Industrial Full-Viewport Twin Blast Door Opening Reveal
 * Inspired directly by Arknights: Endfield's iconic headhunting vault door sequence
 * & ccdr4gon/endfield_menu frame-timed dotted reticle calibration aesthetic:
 * - Zero border-radius, strict industrial palette (#F4F4F2 / #161616 / #FFFA00)
 * - Full-screen interlocking left/right armored blast doors with hazard chevron seam,
 *   hydraulic lock bolts, recessed panel grooves, and stenciled industrial markings
 * - Center rotating dotted calibration reticle + vertical laser scan
 * - Blinding vertical #FFFA00 / white light seam ignites as bolts retract
 * - Heavy doors thunder apart horizontally to reveal the 3 real 1:2 Steam pass cards!
 * - Same unified lifecycle interface: { ptr, pull, frame, dispose, durationAfterDelay, emergeAt }
 */

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const ramp = (x, a, b) => clamp((x - a) / (b - a));
const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t), 4);
const heavyDoorCurve = (t) => {
  const x = clamp(t);
  // Slow heavy static-friction break -> weighted hydraulic glide -> soft pneumatic cushion stop
  if (x < 0.35) return 0.18 * Math.pow(x / 0.35, 2.4);
  if (x < 0.78) {
    const u = (x - 0.35) / 0.43;
    return 0.18 + 0.64 * (u - Math.sin(u * Math.PI * 2) * 0.04);
  }
  const u = (x - 0.78) / 0.22;
  return 0.82 + 0.18 * (1 - Math.pow(1 - u, 3));
};

export function createEndfieldReveal(canvas, overlay) {
  const fx = overlay.getContext('2d');
  const ptr = { x: 0, y: 0 };
  const smoothPtr = { x: 0, y: 0 };

  let lastW = 0;
  let lastH = 0;
  let W = 1280;
  let H = 800;
  let pullProgress = 0;

  function syncSize() {
    const w = Math.max(1, overlay.clientWidth || window.innerWidth);
    const h = Math.max(1, overlay.clientHeight || window.innerHeight);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    W = w;
    H = h;
    const d = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = 1;
    canvas.height = 1;
    overlay.width = Math.round(w * d);
    overlay.height = Math.round(h * d);
    fx.setTransform(d, 0, 0, d, 0, 0);
  }

  function drawHazardStrip(x, y, w, h, stripeW = 14) {
    fx.save();
    fx.beginPath();
    fx.rect(x, y, w, h);
    fx.clip();
    fx.fillStyle = '#161616';
    fx.fillRect(x, y, w, h);
    fx.fillStyle = '#FFFA00';
    for (let sy = y - w; sy < y + h + w; sy += stripeW * 2) {
      fx.beginPath();
      fx.moveTo(x, sy);
      fx.lineTo(x + w, sy + w);
      fx.lineTo(x + w, sy + w + stripeW);
      fx.lineTo(x, sy + stripeW);
      fx.closePath();
      fx.fill();
    }
    fx.restore();
  }

  function drawContourArcs(cx, cy, rStart, rStep, count, color) {
    fx.save();
    fx.strokeStyle = color;
    fx.lineWidth = 1.2;
    for (let i = 0; i < count; i++) {
      fx.beginPath();
      fx.arc(cx, cy, rStart + i * rStep, 0, Math.PI * 2);
      fx.stroke();
    }
    fx.restore();
  }

  function drawDoorPanel(side, offsetX, unlatch, openT) {
    const isLeft = side === 'left';
    const halfW = W * 0.5;
    const x0 = isLeft ? -offsetX : halfW + offsetX;
    const seamX = isLeft ? x0 + halfW : x0;

    fx.save();

    // Heavy armored outer door slab (dark industrial charcoal steel with subtle vertical bevel)
    const metalGrad = isLeft
      ? fx.createLinearGradient(x0, 0, seamX, 0)
      : fx.createLinearGradient(x0, 0, x0 + halfW, 0);
    if (isLeft) {
      metalGrad.addColorStop(0, '#1A1C20');
      metalGrad.addColorStop(0.76, '#23262B');
      metalGrad.addColorStop(0.95, '#2E3238');
      metalGrad.addColorStop(1, '#141619');
    } else {
      metalGrad.addColorStop(0, '#141619');
      metalGrad.addColorStop(0.05, '#2E3238');
      metalGrad.addColorStop(0.24, '#23262B');
      metalGrad.addColorStop(1, '#1A1C20');
    }
    fx.fillStyle = metalGrad;
    fx.fillRect(x0, 0, halfW, H);

    // Recessed off-white armor plate inlay (classic Endfield stark contrast)
    const platePad = Math.max(28, W * 0.032);
    const plateW = halfW - platePad * 2.1;
    const plateH = H * 0.68;
    const plateX = isLeft ? x0 + platePad : seamX + platePad * 1.1;
    const plateY = H * 0.16;
    fx.fillStyle = '#EAEAE6';
    fx.fillRect(plateX, plateY, plateW, plateH);
    fx.strokeStyle = '#161616';
    fx.lineWidth = 2;
    fx.strokeRect(plateX, plateY, plateW, plateH);

    // Subtle topographic concentric lines on the armor plate
    drawContourArcs(
      isLeft ? plateX + plateW * 0.12 : plateX + plateW * 0.88,
      isLeft ? plateY + plateH * 0.18 : plateY + plateH * 0.82,
      46,
      38,
      5,
      'rgba(22, 22, 22, 0.08)',
    );

    // Diagonal 45° subtle engineering hatch strip at top of plate
    fx.save();
    fx.beginPath();
    fx.rect(plateX, plateY, plateW, 24);
    fx.clip();
    fx.fillStyle = '#161616';
    fx.fillRect(plateX, plateY, plateW, 24);
    fx.fillStyle = '#FFFA00';
    for (let sx = plateX - 24; sx < plateX + plateW + 24; sx += 26) {
      fx.beginPath();
      fx.moveTo(sx, plateY + 24);
      fx.lineTo(sx + 10, plateY + 24);
      fx.lineTo(sx + 24, plateY);
      fx.lineTo(sx + 14, plateY);
      fx.closePath();
      fx.fill();
    }
    fx.restore();

    // Vertical hazard chevron strip right along the door split edge
    const hazW = 14;
    const hazX = isLeft ? seamX - hazW - 4 : seamX + 4;
    drawHazardStrip(hazX, 0, hazW, H, 16);

    // Interlocking armored steel teeth along center seam
    fx.fillStyle = '#111215';
    const toothCount = 5;
    for (let i = 0; i < toothCount; i++) {
      const ty = H * (0.12 + i * 0.19);
      const tx = isLeft ? seamX - 18 : seamX;
      fx.fillRect(tx, ty, 18, 22);
      fx.fillStyle = unlatch > 0.2 ? '#FFFA00' : '#4A4E54';
      fx.fillRect(isLeft ? seamX - 12 : seamX + 6, ty + 7, 6, 8);
      fx.fillStyle = '#111215';
    }

    // Hydraulic locking bolts (retract outward before doors part!)
    const retract = unlatch * 34;
    [H * 0.26, H * 0.74].forEach((by) => {
      const bx = isLeft ? seamX - 56 - retract : seamX + 18 + retract;
      fx.fillStyle = '#161616';
      fx.fillRect(bx, by - 12, 38, 24);
      fx.fillStyle = unlatch > 0.35 ? '#FFFA00' : '#646A73';
      fx.fillRect(bx + 6, by - 5, 26, 10);
    });

    // Crisp industrial stenciled markings on both doors
    fx.fillStyle = '#161616';
    fx.font = '800 13px "Consolas", monospace';
    if (isLeft) {
      fx.fillText('// STEAM PICKER · GATE-03', plateX + 20, plateY + 56);
      fx.font = '900 34px "Microsoft YaHei UI", sans-serif';
      fx.fillText('寻访开启', plateX + 20, plateY + 104);
      fx.fillStyle = '#5C5C5C';
      fx.font = '600 12px "Consolas", monospace';
      fx.fillText(`STATE │ ${openT > 0.08 ? 'BREACHING' : unlatch > 0.25 ? 'UNLATCHED' : 'SEALED'}`, plateX + 20, plateY + plateH - 28);
    } else {
      fx.textAlign = 'right';
      fx.fillText('AUTH // ENDFIELD PROTOCOL', plateX + plateW - 20, plateY + 56);
      fx.font = '900 30px "Consolas", monospace';
      fx.fillText('No.03', plateX + plateW - 20, plateY + 102);
      fx.fillStyle = '#5C5C5C';
      fx.font = '600 12px "Consolas", monospace';
      fx.fillText('CLEARANCE │ VERIFIED', plateX + plateW - 20, plateY + plateH - 28);
      fx.textAlign = 'left';
    }

    // Thick black outer seam shadow along inner door edge
    fx.fillStyle = '#0B0C0E';
    fx.fillRect(isLeft ? seamX - 4 : seamX, 0, 4, H);

    fx.restore();
  }

  function frame(time, delay) {
    syncSize();
    smoothPtr.x += (ptr.x - smoothPtr.x) * 0.14;
    smoothPtr.y += (ptr.y - smoothPtr.y) * 0.14;

    const t = time - delay;
    const boot = easeOutQuart(ramp(time, 0, Math.min(0.55, Math.max(0.35, delay * 0.65))));
    // Stage 1: Heavy hydraulic bolt retract & pressure crack (0 -> 0.58s)
    const unlatch = easeOutQuart(Math.max(pullProgress * 0.55, ramp(t, -0.02, 0.58)));
    // Stage 2: Weighted armored blast door slide with friction break & pneumatic cushion (0.48 -> 2.45s)
    const openT = heavyDoorCurve(Math.max(pullProgress * 0.22, ramp(t, 0.48, 2.45)));
    // Stage 3: Long, smooth ambient vault light & shadow fade (1.85 -> 3.05s)
    const lightFade = easeOutQuart(ramp(t, 1.85, 3.05));
    // Subtle seismic door tremor while bolts break free & doors begin moving
    const tremorEnv = t >= 0 && t < 1.25 ? Math.sin(t * Math.PI / 1.25) * (1 - openT * 0.75) : 0;
    const tremorX = tremorEnv * Math.sin(time * 58) * 2.2;
    const tremorY = tremorEnv * Math.cos(time * 47) * 1.4;

    fx.clearRect(0, 0, W, H);

    const cx = W * 0.5;
    const cy = H * 0.5;

    // 1) Deep Vault Interior Shadow + Warm Acid-Yellow Light Shaft behind parting heavy doors
    const seamWidth = 8 + openT * W * 0.62;
    if (lightFade < 0.99 && (unlatch > 0.02 || openT > 0.01)) {
      fx.save();
      // Subtle dark industrial vignette receding smoothly behind the doors
      fx.globalAlpha = (1 - lightFade) * 0.46 * (1 - openT * 0.55);
      fx.fillStyle = '#0D0F13';
      fx.fillRect(0, 0, W, H);

      fx.globalAlpha = (1 - lightFade) * (0.14 + 0.36 * unlatch) * (1 - openT * 0.35);
      const beam = fx.createLinearGradient(cx - seamWidth * 0.75, 0, cx + seamWidth * 0.75, 0);
      beam.addColorStop(0, 'rgba(255, 250, 0, 0)');
      beam.addColorStop(0.30, 'rgba(255, 250, 0, 0.36)');
      beam.addColorStop(0.50, 'rgba(255, 255, 238, 0.72)');
      beam.addColorStop(0.70, 'rgba(255, 250, 0, 0.36)');
      beam.addColorStop(1, 'rgba(255, 250, 0, 0)');
      fx.fillStyle = beam;
      fx.fillRect(0, 0, W, H);
      fx.restore();
    }

    // 2) Heavy Full-Viewport Twin Blast Doors (stay visible smoothly as they clear the screen!)
    const doorOffset = openT * (W * 0.52) + unlatch * 10;
    const doorAlpha = clamp(1 - ramp(t, 2.25, 3.02));
    if (doorAlpha > 0.01 && doorOffset < W * 0.53) {
      fx.save();
      fx.globalAlpha = doorAlpha;
      fx.translate(tremorX, tremorY);
      // Heavy cast drop shadow from both armored doors onto the receding interior
      const leftEdge = W * 0.5 - doorOffset;
      const rightEdge = W * 0.5 + doorOffset;
      if (openT > 0.02) {
        const sL = fx.createLinearGradient(leftEdge, 0, leftEdge + 36, 0);
        sL.addColorStop(0, 'rgba(0,0,0,0.42)');
        sL.addColorStop(1, 'rgba(0,0,0,0)');
        fx.fillStyle = sL;
        fx.fillRect(leftEdge, 0, 36, H);

        const sR = fx.createLinearGradient(rightEdge - 36, 0, rightEdge, 0);
        sR.addColorStop(0, 'rgba(0,0,0,0)');
        sR.addColorStop(1, 'rgba(0,0,0,0.42)');
        fx.fillStyle = sR;
        fx.fillRect(rightEdge - 36, 0, 36, H);
      }
      drawDoorPanel('left', doorOffset, unlatch, openT);
      drawDoorPanel('right', doorOffset, unlatch, openT);
      fx.restore();
    }

    // 3) Center Pressurized Vertical Seam Crack right before doors split
    if (unlatch > 0.05 && openT < 0.28) {
      const seamAlpha = clamp((1 - openT / 0.28) * unlatch * 1.05);
      const crackW = 3 + unlatch * 20;
      fx.save();
      fx.globalAlpha = seamAlpha;
      const g = fx.createLinearGradient(cx - crackW * 2, 0, cx + crackW * 2, 0);
      g.addColorStop(0, 'rgba(255, 250, 0, 0)');
      g.addColorStop(0.35, 'rgba(255, 250, 0, 0.88)');
      g.addColorStop(0.5, '#FFFFFF');
      g.addColorStop(0.65, 'rgba(255, 250, 0, 0.88)');
      g.addColorStop(1, 'rgba(255, 250, 0, 0)');
      fx.fillStyle = g;
      fx.fillRect(cx - crackW * 2, 0, crackW * 4, H);
      fx.restore();
    }

    // 4) Rotating Dotted Calibration Reticle centered on seam (Endfield signature!)
    const reticleAlpha = clamp(boot * (1 - openT * 2.2));
    if (reticleAlpha > 0.02) {
      fx.save();
      fx.translate(cx + smoothPtr.x * 12, cy + smoothPtr.y * 8);
      fx.globalAlpha = reticleAlpha;

      // Outer dashed calibration ring
      fx.save();
      fx.rotate(time * 0.35 + unlatch * 1.4);
      fx.strokeStyle = unlatch > 0.35 ? '#FFFA00' : '#FFFFFF';
      fx.lineWidth = 2;
      fx.setLineDash([12, 10]);
      fx.beginPath();
      fx.arc(0, 0, 86 + unlatch * 26, 0, Math.PI * 2);
      fx.stroke();
      fx.restore();

      // Inner counter-rotating reticle ticks
      fx.save();
      fx.rotate(-time * 0.55 - unlatch * 1.8);
      fx.strokeStyle = 'rgba(255, 250, 0, 0.9)';
      fx.lineWidth = 3;
      fx.setLineDash([4, 18]);
      fx.beginPath();
      fx.arc(0, 0, 56 + unlatch * 18, 0, Math.PI * 2);
      fx.stroke();
      fx.restore();

      // Center diamond lock icon
      fx.fillStyle = unlatch > 0.35 ? '#FFFA00' : '#161616';
      fx.strokeStyle = '#FFFA00';
      fx.lineWidth = 2;
      fx.beginPath();
      fx.moveTo(0, -18);
      fx.lineTo(18, 0);
      fx.lineTo(0, 18);
      fx.lineTo(-18, 0);
      fx.closePath();
      fx.fill();
      fx.stroke();

      // Interactive gate prompt pill below center reticle while sealed
      if (unlatch < 0.25 && openT < 0.08) {
        const pulse = 0.72 + 0.28 * Math.sin(time * 3.8);
        fx.save();
        fx.globalAlpha = reticleAlpha * pulse;
        fx.fillStyle = '#161616';
        fx.fillRect(-108, 122, 216, 30);
        fx.strokeStyle = '#FFFA00';
        fx.lineWidth = 1.5;
        fx.strokeRect(-108, 122, 216, 30);
        fx.fillStyle = '#FFFA00';
        fx.font = '700 12px "Microsoft YaHei UI", "Consolas", sans-serif';
        fx.textAlign = 'center';
        fx.fillText('点击或上下/左右拖动打开大门', 0, 141);
        fx.restore();
      }

      fx.restore();
    }

    // 5) Top 3px Endfield Signature Tri-Color Strip
    if (lightFade < 0.98) {
      const stripW = W * easeOutQuart(ramp(time, 0, 0.3));
      fx.save();
      fx.globalAlpha = 1 - lightFade;
      fx.fillStyle = '#FF00F0';
      fx.fillRect(0, 0, stripW / 3, 3);
      fx.fillStyle = '#FFFA00';
      fx.fillRect(stripW / 3, 0, stripW / 3, 3);
      fx.fillStyle = '#00FFA2';
      fx.fillRect((stripW * 2) / 3, 0, stripW / 3, 3);
      fx.restore();
    }
  }

  function dispose() {
    fx.clearRect(0, 0, W, H);
  }

  syncSize();
  return {
    ptr,
    manualGate: true,
    manualFlip: true,
    emergeAt: 1.18,
    durationAfterDelay: 3.1,
    fadeOutDuration: 0.85,
    pull(p) {
      pullProgress = clamp(p);
    },
    frame,
    dispose,
  };
}
