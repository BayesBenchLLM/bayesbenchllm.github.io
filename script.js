(() => {
  'use strict';

  const themeRoot = document.documentElement;
  const themeToggle = document.getElementById('theme-toggle');
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    themeRoot.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14181c' : '#ffffff');
    if (!themeToggle) return;
    themeToggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
    themeToggle.setAttribute('aria-label', dark ? 'Switch to day mode' : 'Switch to night mode');
  };
  applyTheme(themeRoot.dataset.theme === 'dark' ? 'dark' : 'light');
  themeToggle?.addEventListener('click', () => {
    const next = themeRoot.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('bayesbench-theme', next); } catch (e) {}
    applyTheme(next);
  });

  const copyCite = document.getElementById('copy-cite');
  const bibtex = document.getElementById('bibtex');
  copyCite?.addEventListener('click', async () => {
    const text = bibtex?.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    copyCite.classList.add('copied');
    copyCite.setAttribute('aria-label', 'Copied BibTeX');
    window.setTimeout(() => {
      copyCite.classList.remove('copied');
      copyCite.setAttribute('aria-label', 'Copy BibTeX');
    }, 1600);
  });

  const NS = 'http://www.w3.org/2000/svg';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  /* Run a looping animation only while its figure is on screen. The loop
   * starts from the beginning each time the figure scrolls into view, keeps
   * replaying while it stays visible, and pauses once it scrolls away. */
  const playWhenVisible = (target, render, duration) => {
    let playhead = 0;
    let lastTimestamp = 0;
    let frame = 0;

    const tick = (now) => {
      const dt = Math.min(0.05, (now - lastTimestamp) / 1000);
      lastTimestamp = now;
      playhead = (playhead + dt) % duration;
      render(playhead);
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (frame) return;
      playhead = 0;
      lastTimestamp = performance.now();
      render(0);
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
    };

    render(0);
    if (!('IntersectionObserver' in window)) {
      start();
      return;
    }
    new IntersectionObserver((entries) => {
      entries.forEach((entry) => (entry.isIntersecting ? start() : stop()));
    }, { threshold: 0.3 }).observe(target);
  };

  const el = (tag, attrs, parent) => {
    const element = document.createElementNS(NS, tag);
    if (attrs) {
      for (const key in attrs) {
        element.setAttribute(key, attrs[key]);
      }
    }
    if (parent) parent.appendChild(element);
    return element;
  };

  /* ------------------------------------------------------------------------
   * Pure Native SVG Math & Mixed-Text Renderer (ZERO <foreignObject>)
   * Uses MathJax v4 tex2svg() vector <path> groups + native SVG <text>,
   * eliminating WebKit Bug #23113 (<foreignObject> scaling/opacity detachment).
   * ------------------------------------------------------------------------ */
  const parseRichTokens = (str) => {
    const tokens = [];
    let bold = false;
    let i = 0;
    let buf = '';
    const flushText = () => {
      if (buf) {
        tokens.push({ type: 'text', text: buf, bold });
        buf = '';
      }
    };
    while (i < str.length) {
      if (str[i] === '*' && str[i + 1] === '*') {
        flushText();
        bold = !bold;
        i += 2;
      } else if (str[i] === '$') {
        const end = str.indexOf('$', i + 1);
        if (end !== -1) {
          flushText();
          tokens.push({ type: 'math', tex: str.slice(i + 1, end), bold });
          i = end + 1;
        } else {
          buf += str[i++];
        }
      } else {
        buf += str[i++];
      }
    }
    flushText();
    return tokens;
  };

  const renderSvgMathGroup = async (host) => {
    const tex2svgAsync = window.MathJax?.tex2svgPromise
      ? (tex) => window.MathJax.tex2svgPromise(tex, { display: false })
      : (window.MathJax?.tex2svg
        ? (tex) => Promise.resolve(window.MathJax.tex2svg(tex, { display: false }))
        : null);
    if (!tex2svgAsync) return;
    if (host.dataset.rendered === '1' || host.dataset.rendered === 'pending') return;

    const raw = host.dataset.math;
    if (!raw) return;
    host.dataset.rendered = 'pending';

    const x = parseFloat(host.dataset.x || '0');
    const y = parseFloat(host.dataset.y || '0');
    const fontSize = parseFloat(host.dataset.size || '13.5');
    const align = host.dataset.align || 'center';
    const valign = host.dataset.valign || 'middle';
    const color = host.dataset.color || '#242a30';
    const baseWeight = host.dataset.weight || '400';
    const fontStyle = host.dataset.style || 'normal';
    const maxW = host.dataset.maxW ? parseFloat(host.dataset.maxW) : 0;

    const tokens = parseRichTokens(raw);
    const hasText = tokens.some((t) => t.type === 'text' && t.text.trim().length > 0);
    const mathScale = (fontSize * (hasText ? 1.06 : 1.04)) / 1000;

    /* Pre-render all math tokens asynchronously before mutating SVG DOM */
    const renderedTokens = [];
    for (const tok of tokens) {
      if (tok.type === 'math') {
        /* Wrapping in {...} prevents MathJax v4 inline linebreaks from splitting SVG formulas */
        const mjxNode = await tex2svgAsync('{' + tok.tex + '}');
        renderedTokens.push({ ...tok, mjxNode });
      } else {
        renderedTokens.push(tok);
      }
    }

    while (host.firstChild) host.removeChild(host.firstChild);

    const inner = el('g', {}, host);
    let curX = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const tok of renderedTokens) {
      if (tok.type === 'text') {
        const str = tok.text;
        const trimmed = str.trim();
        if (!trimmed) {
          curX += str.includes('\u2002') ? fontSize * 0.5 : fontSize * 0.28;
          continue;
        }
        if (str.startsWith('\u2002')) curX += fontSize * 0.5;
        else if (str.startsWith(' ')) curX += fontSize * 0.28;

        const tEl = el('text', {
          x: curX.toFixed(2),
          y: '0',
          'font-size': fontSize,
          'font-weight': tok.bold ? '700' : baseWeight,
          'font-style': fontStyle
        }, inner);
        tEl.style.fill = color;
        tEl.textContent = trimmed;
        const w = tEl.getComputedTextLength();
        curX += w;

        if (str.endsWith('\u2002')) curX += fontSize * 0.5;
        else if (str.endsWith(' ')) curX += fontSize * 0.28;
      } else {
        const topSvgs = Array.from(tok.mjxNode.children).filter(
          (child) => child.tagName && child.tagName.toLowerCase() === 'svg'
        );
        for (const mjxSvg of topSvgs) {
          const vb = (mjxSvg.getAttribute('viewBox') || '0 -700 1000 900').split(/\s+/).map(Number);
          const [vbX, vbY, vbW, vbH] = vb;
          const gChild = Array.from(mjxSvg.children).find(
            (child) => child.tagName && child.tagName.toLowerCase() === 'g'
          );
          if (!gChild) continue;

          const adopted = document.importNode(gChild, true);
          adopted.setAttribute('fill', color);
          adopted.setAttribute('stroke', color);

          const wrap = el('g', {
            transform: 'translate(' + (curX - vbX * mathScale).toFixed(2) + ',0) scale(' + mathScale.toFixed(5) + ')'
          }, inner);
          wrap.style.color = color;
          wrap.appendChild(adopted);

          curX += vbW * mathScale;
          const topY = vbY * mathScale;
          const botY = (vbY + vbH) * mathScale;
          if (topY < minY) minY = topY;
          if (botY > maxY) maxY = botY;
        }
      }
    }

    const totalW = curX;
    const fitScale = (maxW > 0 && totalW > maxW) ? (maxW / totalW) : 1;

    let tx = x;
    if (align === 'center') tx = x - (totalW * fitScale) / 2;
    else if (align === 'right') tx = x - totalW * fitScale;

    let ty = y;
    if (valign === 'middle') {
      if (!hasText && Number.isFinite(minY) && Number.isFinite(maxY)) {
        ty = y - ((minY + maxY) / 2) * fitScale;
      } else {
        ty = y + fontSize * 0.34 * fitScale;
      }
    }

    const transform = 'translate(' + tx.toFixed(2) + ',' + ty.toFixed(2) + ')' +
      (fitScale < 1 ? ' scale(' + fitScale.toFixed(4) + ')' : '');
    inner.setAttribute('transform', transform);
    host.dataset.rendered = '1';
  };

  let renderPromise = null;
  const renderAllSvgMath = () => {
    if (!window.MathJax?.tex2svgPromise && !window.MathJax?.tex2svg) return Promise.resolve();
    if (renderPromise) return renderPromise;
    renderPromise = (async () => {
      const hosts = Array.from(document.querySelectorAll('svg g.svg-tex'));
      for (const host of hosts) {
        await renderSvgMathGroup(host);
      }
      document.documentElement.dataset.svgMathReady = '1';
    })();
    return renderPromise;
  };

  window.__renderSvgMath = renderAllSvgMath;

  /* ------------------------------------------------------------------------
   * Bookbag-and-poker-chip figure: chips are drawn one per step and the
   * Bayesian posterior on bag A is extended after each draw. The static
   * markup holds the final state, so the figure reads fine without script.
   * ------------------------------------------------------------------------ */
  const bookbag = document.getElementById('bookbag-fig');
  if (bookbag) {
    const SEQ = 'RRBRRRBRBR';
    const RATIO = 7 / 3;
    const X = (t) => 370 + 45 * t;
    const Y = (p) => 182 - 100 * p;
    const posterior = [0.5];
    let lead = 0;
    for (const chip of SEQ) {
      lead += chip === 'R' ? 1 : -1;
      posterior.push(1 / (1 + Math.pow(RATIO, -lead)));
    }

    const chips = Array.from(bookbag.querySelectorAll('.bb-chip'));
    const dots = Array.from(bookbag.querySelectorAll('.bb-dot'));
    const curve = bookbag.querySelector('#bb-curve');
    const value = bookbag.querySelector('#bb-value');
    const N = SEQ.length;
    const STEP = 0.9;
    const HOLD = 2.8;
    const DURATION = N * STEP + 0.4 + HOLD;
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const lerp = (a, b, u) => a + (b - a) * u;

    const render = (time) => {
      for (let i = 0; i < N; i++) {
        const a = clamp((time - i * STEP - 0.1) / 0.3, 0, 1);
        chips[i].setAttribute('opacity', a.toFixed(3));
        chips[i].setAttribute('transform', 'translate(0 ' + ((1 - a) * -12).toFixed(2) + ')');
      }
      const pts = [[X(0), Y(posterior[0])]];
      let last = 0;
      for (let i = 0; i < N; i++) {
        const s = clamp((time - i * STEP - 0.4) / 0.35, 0, 1);
        if (s <= 0) break;
        pts.push([lerp(X(i), X(i + 1), s), lerp(Y(posterior[i]), Y(posterior[i + 1]), s)]);
        if (s >= 1) last = i + 1;
      }
      curve.setAttribute('d', 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L'));
      dots.forEach((dot, k) => dot.setAttribute('opacity', k <= last ? '1' : '0'));
      value.setAttribute('x', String(X(last)));
      value.setAttribute('y', (Y(posterior[last]) - 11).toFixed(1));
      value.textContent = posterior[last].toFixed(2);
    };

    if (chips.length === N && dots.length === N + 1 && curve && value) {
      if (reducedMotion) render(DURATION);
      else playWhenVisible(bookbag, render, DURATION);
    }
  }

  /* ------------------------------------------------------------------------
   * Shared timeline helpers for the two simulation diagrams.
   * ------------------------------------------------------------------------ */
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const span = (u, a, b) => clamp01((u - a) / (b - a));
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const bump = (u, a, b) => Math.sin(Math.PI * span(u, a, b));
  const mix = (a, b, u) => a + (b - a) * u;
  const mixArr = (a, b, u) => a.map((v, k) => mix(v, b[k], u));
  const setOp = (node, v) => node && node.setAttribute('opacity', clamp01(v).toFixed(3));
  const alongPath = (path, u) => {
    const len = path.getTotalLength();
    return path.getPointAtLength(ease(clamp01(u)) * len);
  };
  const travel = (dot, path, u) => {
    if (u <= 0 || u >= 1) { setOp(dot, 0); return; }
    const pt = alongPath(path, u);
    dot.setAttribute('cx', pt.x.toFixed(1));
    dot.setAttribute('cy', pt.y.toFixed(1));
    setOp(dot, Math.min(1, u * 10, (1 - u) * 10));
  };
  const setBars = (nodes, values, base, maxH) => {
    const top = Math.max(...values);
    const spread = top - Math.min(...values);
    nodes.forEach((bar) => {
      const k = Number(bar.dataset.k);
      const h = values[k] * maxH;
      bar.setAttribute('y', (base - h).toFixed(1));
      bar.setAttribute('height', h.toFixed(1));
      bar.setAttribute('stroke-width', spread > 0.02 && values[k] > top - 0.005 ? '2' : '1.1');
    });
  };
  const runTimeline = (svg, render, duration) => {
    if (reducedMotion) render(duration - 1.2);
    else playWhenVisible(svg, render, duration);
  };

  /* ------------------------------------------------------------------------
   * Cold-start recommender: a hidden type is drawn for the new user, who then
   * rates one movie per turn; the model's type posterior and its prediction
   * for the held-out movie update after each rating.
   * ------------------------------------------------------------------------ */
  const recFig = document.getElementById('rec-fig');
  if (recFig) {
    const means = JSON.parse(recFig.dataset.means);
    const held = JSON.parse(recFig.dataset.held);
    const trueType = Number(recFig.dataset.true);
    const sig2 = Number(recFig.dataset.sig2);
    const ratings = means[trueType];
    const post = [[0.25, 0.25, 0.25, 0.25]];
    let logw = [0, 0, 0, 0];
    ratings.forEach((r, i) => {
      logw = logw.map((lw, k) => lw - Math.pow(r - means[k][i], 2) / sig2);
      const m = Math.max(...logw);
      const w = logw.map((l) => Math.exp(l - m));
      const total = w.reduce((a, b) => a + b, 0);
      post.push(w.map((x) => x / total));
    });
    const pred = post.map((p) => p.reduce((acc, pk, k) => acc + pk * held[k], 0));

    const cards = Array.from(recFig.querySelectorAll('.rec-card'));
    const bands = Array.from(recFig.querySelectorAll('.rec-band'));
    const bars = Array.from(recFig.querySelectorAll('.rec-bar'));
    const q = (sel) => recFig.querySelector(sel);
    const drawPath = q('#rec-draw-path');
    const typeDot = q('#rec-pulse-type');
    const dot = q('#rec-pulse');
    const badge = q('#rec-badge');
    const userHl = q('#rec-user-hl');
    const modelHl = q('#rec-model-hl');
    const screen = q('#rec-screen');
    const starBand = q('#rec-band-star');
    const clipRect = q('#rec-pred-clip-rect');
    const predText = q('#rec-pred-value');

    const INTRO = 1.8;
    const TURN = 3.4;
    const N = ratings.length;
    const HOLD = 2.8;
    const RESET = 0.8;
    const DURATION = INTRO + N * TURN + HOLD + RESET;
    const STAR_W = 88;

    const render = (T) => {
      const reset = ease(span(T, DURATION - RESET, DURATION));
      const keep = 1 - reset;

      travel(typeDot, drawPath, span(T, 0.25, 1.45));
      setOp(badge, span(T, 1.35, 1.65) * keep);

      let p = post[0];
      let yhat = pred[0];
      let userGlow = 0;
      let modelGlow = 0;
      let starGlow = 0;
      setOp(dot, 0);

      cards.forEach((card, i) => {
        const u = T - (INTRO + i * TURN);
        const a = ease(span(u, 0, 0.45));
        card.setAttribute('transform', `translate(${(Number(card.dataset.cx) - 38 + (1 - a) * 22).toFixed(1)} 246)`);
        setOp(card, span(u, 0, 0.45) * keep);
        setOp(card.querySelector('.rec-card-hl'), span(u, 0, 0.3) * (1 - span(u, TURN - 0.5, TURN)));
        card.querySelectorAll('.rec-star').forEach((st) => {
          const j = Number(st.dataset.j);
          setOp(st, j < ratings[i] ? span(u, 0.6 + 0.13 * j, 0.7 + 0.13 * j) : 0);
        });
        setOp(bands[i], 0.95 * span(u, 0, 0.3) * (1 - span(u, 2.1, 2.5)));
        userGlow = Math.max(userGlow, bump(u, 0.45, 1.35));

        const du = span(u, 1.35, 1.95);
        if (du > 0 && du < 1) {
          const x0 = Number(card.dataset.cx);
          dot.setAttribute('cx', mix(x0, 536, ease(du)).toFixed(1));
          dot.setAttribute('cy', '300');
          setOp(dot, Math.min(1, du * 10, (1 - du) * 10));
        }
        modelGlow = Math.max(modelGlow, bump(u, 1.85, 2.6));
        starGlow = Math.max(starGlow, bump(u, 2.0, 3.0));
        const e = ease(span(u, 2.0, 2.6));
        if (u >= 2.0) {
          p = mixArr(post[i], post[i + 1], e);
          yhat = mix(pred[i], pred[i + 1], e);
        }
      });

      p = mixArr(p, post[0], reset);
      yhat = mix(yhat, pred[0], reset);
      setBars(bars, p, 350, 96);
      clipRect.setAttribute('width', (yhat / 5 * STAR_W).toFixed(1));
      predText.textContent = yhat.toFixed(1);
      setOp(userHl, userGlow);
      setOp(modelHl, modelGlow);
      setOp(screen, 0.55 * modelGlow);
      setOp(starBand, 0.95 * starGlow);
    };

    runTimeline(recFig, render, DURATION);
  }

  /* ------------------------------------------------------------------------
   * User simulator: the source case is decomposed into storyboard segments,
   * the simulator is assigned a style, and each turn carries one clean
   * segment plus private steering into a styled message. The steering tag is
   * stripped before the evaluated model replies; then its beliefs are polled.
   * ------------------------------------------------------------------------ */
  const simFig = document.getElementById('sim-fig');
  if (simFig) {
    const stylePost = JSON.parse(simFig.dataset.style);
    const labelPost = JSON.parse(simFig.dataset.label);
    const q = (sel) => simFig.querySelector(sel);
    const segs = Array.from(simFig.querySelectorAll('.sim-seg'));
    const bubbles = Array.from(simFig.querySelectorAll('.sim-bubble'));
    const styleBars = Array.from(simFig.querySelectorAll('.sim-bar-style'));
    const labelBars = Array.from(simFig.querySelectorAll('.sim-bar-label'));
    const stylePath = q('#sim-style-path');
    const busPath = q('#sim-bus-path');
    const styleDot = q('#sim-pulse-style');
    const token = q('#sim-token');
    const dot = q('#sim-pulse');
    const cardHl = q('#sim-card-hl');
    const chipsHl = q('#sim-chips-hl');
    const badge = q('#sim-badge');
    const userHl = q('#sim-user-hl');
    const modelHl = q('#sim-model-hl');
    const screen = q('#sim-screen');
    const zhat = q('#sim-zhat');
    const yhatLabel = Array.from(simFig.querySelectorAll('g.svg-tex')).find((g) => (g.dataset.math || '').startsWith('predicted label'));
    const DOC_X = 580;

    const DECOMP = 2.0;
    const ASSIGN = 1.6;
    const TURN = 3.7;
    const N = 3;
    const HOLD = 2.8;
    const RESET = 0.8;
    const START = DECOMP + ASSIGN;
    const DURATION = START + N * TURN + HOLD + RESET;

    const render = (T) => {
      const reset = ease(span(T, DURATION - RESET, DURATION));
      const keep = 1 - reset;

      segs.forEach((seg, i) => {
        const a = span(T, 0.3 + 0.24 * i, 0.75 + 0.24 * i);
        const dx = (DOC_X - Number(seg.dataset.cx)) * (1 - ease(a));
        seg.setAttribute('transform', `translate(${dx.toFixed(1)} 0)`);
        setOp(seg, a * keep);
        const hl = seg.querySelector('.sim-seg-hl');
        if (hl) {
          const u = T - (START + i * TURN);
          setOp(hl, i < N ? span(u, 0, 0.25) * (1 - span(u, 1.1, 1.5)) : 0);
        }
      });

      setOp(cardHl, span(T, DECOMP, DECOMP + 0.3) * keep);
      travel(styleDot, stylePath, span(T, DECOMP + 0.3, DECOMP + 1.3));
      setOp(badge, span(T, DECOMP + 1.2, DECOMP + 1.5) * keep);

      let sp = stylePost[0];
      let lp = labelPost[0];
      let chipGlow = 0;
      let userGlow = 0;
      let modelGlow = 0;
      let tokenShown = false;
      setOp(dot, 0);

      for (let k = 0; k < N; k++) {
        const u = T - (START + k * TURN);
        const tu = span(u, 0.15, 1.05);
        if (tu > 0 && tu < 1) {
          const pt = alongPath(busPath, tu);
          token.setAttribute('transform', `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
          setOp(token, Math.min(1, tu * 10, (1 - tu) * 10));
          tokenShown = true;
        }
        const su = span(u, 0.35, 1.05);
        if (su > 0 && su < 1) travel(styleDot, stylePath, su);
        chipGlow = Math.max(chipGlow, bump(u, 0.2, 1.0));
        userGlow = Math.max(userGlow, bump(u, 0.95, 1.75));
        modelGlow = Math.max(modelGlow, bump(u, 2.0, 2.9));

        const du = span(u, 2.45, 2.85);
        if (du > 0 && du < 1) {
          dot.setAttribute('cx', mix(604, 664, ease(du)).toFixed(1));
          dot.setAttribute('cy', '300');
          setOp(dot, Math.min(1, du * 10, (1 - du) * 10));
        }
        if (u >= 2.75) {
          const e = ease(span(u, 2.75, 3.3));
          sp = mixArr(stylePost[k], stylePost[k + 1], e);
          lp = mixArr(labelPost[k], labelPost[k + 1], e);
        }
      }
      if (!tokenShown) setOp(token, 0);

      bubbles.forEach((b) => {
        const k = Number(b.dataset.turn);
        const u = T - (START + k * TURN);
        if (b.dataset.side === 'user') {
          const a = span(u, 1.05, 1.45);
          b.setAttribute('transform', `translate(${((1 - ease(a)) * -14).toFixed(1)} 0)`);
          setOp(b, a * keep);
          const steer = b.querySelector('.sim-steer');
          const strip = span(u, 1.7, 2.1);
          steer.setAttribute('transform', `translate(${(8 * ease(strip)).toFixed(1)} ${(-5 * ease(strip)).toFixed(1)})`);
          setOp(steer, span(u, 1.05, 1.3) * (1 - strip));
        } else {
          const a = span(u, 2.05, 2.45);
          b.setAttribute('transform', `translate(${((1 - ease(a)) * 14).toFixed(1)} 0)`);
          setOp(b, a * keep);
        }
      });

      sp = mixArr(sp, stylePost[0], reset);
      lp = mixArr(lp, labelPost[0], reset);
      setBars(styleBars, sp, 350, 96);
      setBars(labelBars, lp, 350, 96);
      const polled = span(T - START, 2.75, 3.1) * keep;
      setOp(zhat, polled);
      setOp(yhatLabel, polled);
      setOp(chipsHl, chipGlow);
      setOp(userHl, userGlow);
      setOp(modelHl, modelGlow);
      setOp(screen, 0.55 * modelGlow);
    };

    runTimeline(simFig, render, DURATION);
  }

  /* If MathJax already completed startup before script.js ran, render SVG math now */
  if (window.MathJax?.startup?.promise) {
    window.MathJax.startup.promise.then(renderAllSvgMath);
  } else if (window.MathJax?.tex2svgPromise || window.MathJax?.tex2svg) {
    renderAllSvgMath();
  }
})();
