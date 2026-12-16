(() => {
  const COLORS = ['red', 'blue', 'green', 'yellow'];
  const COLOR_NAMES = { red: 'লাল', blue: 'নীল', green: 'সবুজ', yellow: 'হলুদ' };
  const COLOR_VARS = { red: '--red', blue: '--blue', green: '--green', yellow: '--yellow' };
  const CARD_LABELS = {
    skip: '⊘', reverse: '↻', draw2: '+2', draw4: '+4', draw6: '+6', draw10: '+10',
    skipall: 'ALL', discardall: 'ALL', wildreverse4: '+4', wild: 'WILD', roulette: 'CLR'
  };
  const CARD_NAMES = {
    skip: 'স্কিপ', reverse: 'দিক বদল', draw2: '২টি টানো', draw4: '৪টি টানো', draw6: '৬টি টানো', draw10: '১০টি টানো',
    skipall: 'সবাই স্কিপ', discardall: 'সব ফেলে দাও', wildreverse4: 'দিক বদল +৪', wild: 'ওয়াইল্ড', roulette: 'কালার রুলেট'
  };
  const $ = id => document.getElementById(id);
  const engine = new NoMercyEngine();
  const el = {
    hand: $('playerHand'), discard: $('discardStack'), deck: $('drawPile'), drawBtn: $('drawBtn'), drawText: $('drawButtonText'),
    status: $('statusText'), sub: $('subStatus'), count: $('handCount'), playerCount: $('playerCardCount'), deckCount: $('deckCount'),
    toast: $('challengeToast'), modal: $('modal'), content: $('modalContent'), message: $('liveMessage'), turn: $('turnText'),
    direction: document.querySelector('.direction'), indicator: $('turnIndicator'), youTurn: $('youTurn'), hint: $('handHint'),
    unoBtn: $('unoBtn'), sortBtn: $('sortBtn'), modalClose: $('modalClose'), roomStatus: $('roomStatus'), gameMode: $('gameModeText')
  };
  let botTimer = 0;
  let toastTimer = 0;
  let soundOn = false;
  try { soundOn = window.localStorage.getItem('unoNoMercySound') === 'on'; } catch (_) { /* Storage can be disabled in private browsing. */ }
  let audioContext = null;
  let modalLocked = false;
  let opponentRenderSignature = null;
  let handRenderSignature = null;
  let handLayoutSignature = null;
  let onlineSession = null;
  let onlineActionPending = false;
  let onlineReconnectNoticeShown = false;
  let draggedCard = null;
  let suppressedCardClick = null;
  const deviceInfo = window.navigator || {};
  const lowPowerMode = Boolean(deviceInfo.connection?.saveData || (deviceInfo.hardwareConcurrency > 0 && deviceInfo.hardwareConcurrency <= 4) || (deviceInfo.deviceMemory > 0 && deviceInfo.deviceMemory <= 4));
  if (lowPowerMode) document.documentElement.classList.add('low-power-mode');

  function showToast(text, duration = 2200) {
    el.message.textContent = text;
    el.message.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.message.classList.remove('show'), duration);
  }

  function getAudioContext() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    audioContext ||= new AudioContext();
    if (audioContext.state === 'suspended') audioContext.resume();
    return audioContext;
  }

  function beep(frequency = 420, duration = 0.07) {
    if (!soundOn) return;
    try {
      const context = getAudioContext();
      if (!context) return;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(frequency, context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(90, frequency * 0.72), context.currentTime + duration);
      gain.gain.setValueAtTime(0.022, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + duration);
    } catch (_) { /* Audio is optional; game play must never depend on it. */ }
  }

  function cardSound(kind = 'play', value = '') {
    if (!soundOn) return;
    try {
      const context = getAudioContext();
      if (!context) return;
      const now = context.currentTime;
      const noiseLength = kind === 'draw' ? 0.11 : kind === 'land' ? 0.045 : 0.075;
      const buffer = context.createBuffer(1, Math.floor(context.sampleRate * noiseLength), context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let index = 0; index < data.length; index += 1) {
        const fade = 1 - index / data.length;
        data[index] = (Math.random() * 2 - 1) * fade * fade;
      }
      const noise = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const noiseGain = context.createGain();
      noise.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.value = kind === 'draw' ? 1250 : kind === 'land' ? 2400 : 1900;
      filter.Q.value = 0.7;
      noiseGain.gain.setValueAtTime(kind === 'draw' ? 0.035 : kind === 'land' ? 0.013 : 0.027, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + noiseLength);
      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(context.destination);
      noise.start(now);
      noise.stop(now + noiseLength);

      if (kind === 'play') {
        const tone = context.createOscillator();
        const thump = context.createGain();
        const action = ['draw2', 'draw4', 'draw6', 'draw10', 'wildreverse4'].includes(value);
        tone.type = 'sine';
        tone.frequency.setValueAtTime(action ? 145 : 205, now);
        tone.frequency.exponentialRampToValueAtTime(action ? 72 : 105, now + 0.095);
        thump.gain.setValueAtTime(action ? 0.08 : 0.045, now);
        thump.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        tone.connect(thump);
        thump.connect(context.destination);
        tone.start(now);
        tone.stop(now + 0.105);
      }
    } catch (_) { /* Audio is optional; game play must never depend on it. */ }
  }

  function cardText(card) {
    return CARD_LABELS[card.value] || card.value;
  }

  function iconMarkup(value) {
    const icons = {
      skip: '<svg class="action-symbol" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="22"/><path d="M16 48 48 16"/></svg>',
      reverse: '<svg class="action-symbol reverse-symbol" viewBox="0 0 64 64" aria-hidden="true"><path d="M14 27a20 20 0 0 1 35-9l3 4M52 16v9h-9M50 37a20 20 0 0 1-35 9l-3-4M12 48v-9h9"/></svg>',
      skipall: '<svg class="action-symbol" viewBox="0 0 64 64" aria-hidden="true"><circle cx="20" cy="21" r="7"/><circle cx="44" cy="21" r="7"/><path d="M8 49c1-10 5-15 12-15s11 5 12 15M32 49c1-10 5-15 12-15s11 5 12 15M11 52 53 12"/></svg>',
      discardall: '<svg class="action-symbol discard-symbol" viewBox="0 0 64 64" aria-hidden="true"><path d="m9 33 13-13 12 12-13 13zM23 43l12-12 12 12-12 12zM16 16h19l6 7M32 10l9 13-14 1"/><path d="M35 19h17v25H35"/></svg>',
      roulette: '<svg class="action-symbol wild-stack" viewBox="0 0 72 72" aria-hidden="true"><rect x="9" y="22" width="21" height="30" rx="3" fill="#ed252b"/><rect x="21" y="9" width="21" height="30" rx="3" fill="#1474d4"/><rect x="37" y="18" width="21" height="30" rx="3" fill="#19a447"/><rect x="29" y="37" width="21" height="27" rx="3" fill="#f0c51a"/><path d="M35 44c-6-8-16-2-10 4m17-1c-4 8-14 5-11-1" fill="none" stroke="#080808" stroke-width="3" stroke-linecap="round"/></svg>'
    };
    const cardStack = (count, colored = false) => {
      const two = [[17, 26], [31, 14]];
      const three = [[8, 31], [22, 20], [36, 9]];
      const six = [[5, 22], [15, 9], [25, 22], [35, 9], [13, 36], [32, 34]];
      const spots = count === 2 ? two : count > 3 ? six : three;
      return `<svg class="action-symbol draw-stack${colored ? ' colored-stack' : ''}" viewBox="0 0 64 64" aria-hidden="true">${spots.slice(0, count).map(([x, y], index) => `<rect x="${x}" y="${y}" width="19" height="25" rx="2.5" ${colored ? `class="tile-${index}"` : ''}/>`).join('')}</svg>`;
    };
    if (value === '7') return '<span class="card-value">7</span>';
    if (value === '0') return '<span class="card-value">0</span>';
    if (/^[1-9]$/.test(String(value))) return `<span class="card-value">${value}</span>`;
    if (value === 'draw2') return cardStack(2);
    if (value === 'draw4') return cardStack(3);
    if (value === 'draw6') return cardStack(6, true);
    if (value === 'draw10') return cardStack(6, true);
    if (value === 'wildreverse4') return `<span class="face-combo reverse-wild">${icons.roulette}${icons.reverse}</span>`;
    if (value === 'wild') return icons.roulette;
    if (value === 'roulette') return `<span class="roulette-face">${icons.roulette}<b>COLOR ROULETTE</b></span>`;
    return icons[value] || `<span class="card-value">${value}</span>`;
  }


  function cardAccessibleName(card) {
    const color = card.color === 'wild' ? 'ওয়াইল্ড' : COLOR_NAMES[card.color];
    return `${color} ${CARD_NAMES[card.value] || card.value}`;
  }

  function createCardElement(card, small = false) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = `card playing-card ${card.color}${!small && engine.canPlay(card) ? ' playable' : ''}`;
    node.dataset.id = card.id;
    node.dataset.value = card.value;
    node.dataset.signature = `${card.id}:${card.color}:${card.value}:${card.chosenColor || ''}`;
    node.setAttribute('aria-label', cardAccessibleName(card));
    if (small) {
      node.tabIndex = -1;
      node.setAttribute('aria-hidden', 'true');
    }
    const label = cardText(card);
    const inner = document.createElement('span');
    inner.className = 'card-inner';
    const main = document.createElement('span');
    main.className = `card-face${card.color === 'wild' ? ' wild-label' : ''}`;
    main.innerHTML = iconMarkup(card.value);
    inner.append(main);
    node.append(inner);
    const topLeft = document.createElement('span');
    topLeft.className = 'card-corner tl';
    topLeft.textContent = label.replace('\n', ' ');
    const bottomRight = document.createElement('span');
    bottomRight.className = 'card-corner br';
    bottomRight.textContent = label.replace('\n', ' ');
    if (card.value === '0' || card.value === '7') {
      const hintText = card.value === '0' ? '↻' : '⇄';
      [topLeft, bottomRight].forEach(corner => {
        const hint = document.createElement('i');
        hint.className = 'corner-action-hint';
        hint.textContent = hintText;
        corner.append(hint);
      });
    }
    node.append(topLeft, bottomRight);
    if (card.color === 'wild' && card.chosenColor) {
      const chip = document.createElement('span');
      chip.className = 'wild-color-chip';
      chip.style.background = `var(${COLOR_VARS[card.chosenColor]})`;
      chip.setAttribute('aria-label', `নির্বাচিত রং ${COLOR_NAMES[card.chosenColor]}`);
      node.append(chip);
    }
    if (!small) {
      node.addEventListener('click', event => {
        if (suppressedCardClick?.id === card.id && window.performance.now() < suppressedCardClick.until) {
          suppressedCardClick = null;
          event.preventDefault();
          return;
        }
        playHumanCard(card.id);
      });
      node.addEventListener('pointerdown', event => beginCardDrag(event, node, card.id));
      node.addEventListener('pointermove', event => moveCardDrag(event, node));
      node.addEventListener('pointerup', event => finishCardDrag(event, node, false));
      node.addEventListener('pointercancel', event => finishCardDrag(event, node, true));
      node.addEventListener('lostpointercapture', event => finishCardDrag(event, node, true));
    }
    return node;
  }

  function beginCardDrag(event, node, cardId) {
    if (event.button !== 0 || !event.isPrimary || !node.classList.contains('playable') || draggedCard) return;
    draggedCard = { id: cardId, node, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false };
  }

  function moveCardDrag(event, node) {
    const drag = draggedCard;
    if (!drag || drag.node !== node || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    const dx = drag.x - drag.startX;
    const dy = drag.y - drag.startY;
    if (!drag.active && dy < -15 && -dy > Math.abs(dx) * .55) {
      drag.active = true;
      node.classList.add('card-dragging');
      try { node.setPointerCapture(event.pointerId); } catch (_) { /* Capture is a progressive enhancement. */ }
    }
    if (!drag.active) return;
    event.preventDefault();
    const tilt = Math.max(-12, Math.min(12, dx * .075));
    node.style.transform = `translate3d(${dx}px,${dy}px,0) rotate(${tilt}deg) scale(1.045)`;
    node.style.zIndex = '20';
  }

  function finishCardDrag(event, node, cancelled) {
    const drag = draggedCard;
    if (!drag || drag.node !== node || (event.pointerId !== undefined && drag.pointerId !== event.pointerId)) return;
    draggedCard = null;
    if (!drag.active) {
      const dx = drag.x - drag.startX;
      const dy = drag.y - drag.startY;
      if (!cancelled && dx * dx + dy * dy > 144) {
        suppressedCardClick = { id: drag.id, until: window.performance.now() + 350 };
        window.setTimeout(() => { if (suppressedCardClick?.id === drag.id) suppressedCardClick = null; }, 400);
      }
      return;
    }
    event.preventDefault?.();
    const pile = el.discard.getBoundingClientRect();
    const releasedOnPile = drag.x >= pile.left - 38 && drag.x <= pile.right + 38 && drag.y >= pile.top - 42 && drag.y <= pile.bottom + 42;
    const played = !cancelled && (drag.startY - drag.y > 68 || releasedOnPile);
    if (played) {
      suppressedCardClick = { id: drag.id, until: window.performance.now() + 500 };
      playHumanCard(drag.id);
      window.setTimeout(() => { if (suppressedCardClick?.id === drag.id) suppressedCardClick = null; }, 550);
    }
    const settle = () => {
      node.classList.remove('card-dragging');
      node.style.transform = '';
      node.style.zIndex = '';
    };
    if (played) window.requestAnimationFrame(settle);
    else {
      node.style.transform = '';
      node.style.zIndex = '';
      node.classList.remove('card-dragging');
    }
  }

  function renderOpponents() {
    const signature = `${engine.current}|${engine.players.slice(1).map(player => `${player.id}:${player.name}:${player.short}:${player.hand.length}:${player.eliminated}`).join('|')}`;
    if (signature === opponentRenderSignature) return;
    opponentRenderSignature = signature;
    for (let index = 1; index < engine.players.length; index += 1) {
      const player = engine.players[index];
      const box = $(`opp-${index}`);
      box.replaceChildren();
      const seat = document.createElement('div');
      const isCurrent = engine.current === player.id && engine.phase !== 'over';
      seat.className = `opponent-card${player.eliminated ? ' opponent-eliminated' : ''}${isCurrent ? ' opponent-current' : ''}`;
      const avatar = document.createElement('span');
      avatar.className = `avatar bot-${index}`;
      avatar.textContent = player.eliminated ? 'OUT' : player.short;
      const meta = document.createElement('span');
      meta.className = 'player-meta';
      const name = document.createElement('b');
      name.textContent = player.name;
      const count = document.createElement('small');
      count.textContent = player.eliminated ? 'বাদ পড়েছে' : `${player.hand.length}টি কার্ড`;
      meta.append(name, count);
      seat.append(avatar, meta);
      if (!player.eliminated && player.hand.length > 0) {
        const backs = document.createElement('span');
        backs.className = 'mini-card-row';
        backs.setAttribute('aria-hidden', 'true');
        const visibleBacks = Math.min(player.hand.length, 5);
        for (let card = 0; card < visibleBacks; card += 1) {
          const back = document.createElement('i');
          back.className = 'mini-back';
          const fanOffset = card - (visibleBacks - 1) / 2;
          back.style.setProperty('--fan-tilt', `${fanOffset * 4}deg`);
          back.style.setProperty('--fan-lift', `${-Math.abs(fanOffset)}px`);
          backs.append(back);
        }
        seat.append(backs);
      }
      box.append(seat);
    }
  }

  function renderDiscard() {
    const visible = engine.discard.slice(-3);
    const currentCards = [...el.discard.children].map(node => node.dataset.signature);
    if (currentCards.length === visible.length && visible.every((card, index) => `${card.id}:${card.color}:${card.value}:${card.chosenColor || ''}` === currentCards[index])) return;
    el.discard.replaceChildren();
    visible.forEach(card => el.discard.append(createCardElement(card, true)));
  }

  function renderHand() {
    const hand = engine.players[0].hand;
    const handWidth = el.hand.clientWidth;
    const visualSignature = `${window.innerWidth}:${handWidth}|${hand.map(card => `${card.id}:${card.color}:${card.value}:${card.chosenColor || ''}:${engine.canPlay(card, 0) ? 1 : 0}`).join('|')}`;
    if (visualSignature === handRenderSignature) return;
    handRenderSignature = visualSignature;
    const layoutSignature = `${window.innerWidth}:${handWidth}|${hand.map(card => card.id).join(',')}`;
    const layoutChanged = layoutSignature !== handLayoutSignature;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const animateLayout = layoutChanged && !reducedMotion && !lowPowerMode && window.innerWidth > 760 && hand.length <= 12;
    const existing = new Map([...el.hand.querySelectorAll('.card')].map(node => [node.dataset.signature, node]));
    const previous = new Map();
    if (animateLayout) existing.forEach((node, signature) => previous.set(signature, node.getBoundingClientRect()));
    const handsTransferred = engine.lastEvent?.type === 'rotate' || engine.lastEvent?.swappedWith !== undefined;
    const hasNewCards = hand.some(card => !existing.has(`${card.id}:${card.color}:${card.value}:${card.chosenColor || ''}`));
    const deckRect = animateLayout && existing.size && hasNewCards && !handsTransferred ? el.deck.getBoundingClientRect() : null;
    const center = (hand.length - 1) / 2;
    const spread = Math.min(8, Math.max(3, hand.length * 0.55));
    const nodes = hand.map((card, index) => {
      const signature = `${card.id}:${card.color}:${card.value}:${card.chosenColor || ''}`;
      const face = existing.get(signature) || createCardElement(card);
      face.className = `card playing-card ${card.color}${engine.canPlay(card, 0) ? ' playable' : ''}`;
      const tilt = center === 0 ? 0 : ((index - center) / center) * spread;
      face.style.setProperty('--tilt', `${tilt.toFixed(1)}deg`);
      return face;
    });
    let cursor = el.hand.firstElementChild;
    nodes.forEach(node => {
      if (node === cursor) cursor = cursor.nextElementSibling;
      else el.hand.insertBefore(node, cursor);
    });
    while (cursor) {
      const next = cursor.nextElementSibling;
      cursor.remove();
      cursor = next;
    }
    const firstCard = el.hand.firstElementChild;
    if (hand.length > 7 && firstCard) {
      const cardWidth = firstCard.offsetWidth || 84;
      const available = Math.max(240, el.hand.clientWidth - 20);
      const spacing = Math.max(cardWidth * 0.42, Math.min(cardWidth - 14, (available - cardWidth) / (hand.length - 1)));
      el.hand.style.setProperty('--card-overlap', `${Math.max(0, cardWidth - spacing)}px`);
    } else {
      el.hand.style.removeProperty('--card-overlap');
    }
    handLayoutSignature = layoutSignature;
    if (!animateLayout || !existing.size || typeof nodes[0]?.animate !== 'function') return;
    let dealtCount = 0;
    nodes.forEach(node => {
      const rect = node.getBoundingClientRect();
      const oldRect = previous.get(node.dataset.signature);
      const tilt = node.style.getPropertyValue('--tilt') || '0deg';
      if (oldRect) {
        const dx = oldRect.left - rect.left;
        const dy = oldRect.top - rect.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          node.animate([
            { transform: `translate(${dx}px, ${dy}px) rotate(${tilt})` },
            { transform: `translate(0, 0) rotate(${tilt})` }
          ], { duration: 210, easing: 'cubic-bezier(.2,.75,.2,1)' });
        }
      } else if (deckRect && dealtCount < 6 && rect.width && rect.height) {
        const dx = deckRect.left + deckRect.width / 2 - (rect.left + rect.width / 2);
        const dy = deckRect.top + deckRect.height / 2 - (rect.top + rect.height / 2);
        const arc = Math.min(52, Math.max(22, Math.abs(dx) * 0.12));
        node.animate([
          { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) rotate(-5deg) rotateX(8deg) scale(.94)` },
          { opacity: 1, offset: .62, transform: `translate3d(${dx * .42}px, ${dy * .42 - arc}px, 0) rotate(3deg) rotateX(-8deg) scale(1.03)` },
          { opacity: 1, transform: `translate3d(0, 0, 0) rotate(${tilt}) rotateX(0) scale(1)` }
        ], { duration: 340, delay: dealtCount * 22, easing: 'cubic-bezier(.2,.75,.2,1)', fill: 'backwards' });
        dealtCount += 1;
      }
    });
  }

  function isHumanTurn() {
    if (onlineSession) return onlineSession.status === 'started' && !onlineActionPending && !engine.winner && engine.phase === 'turn' && engine.current === 0;
    return !engine.winner && engine.phase !== 'over' && engine.current === 0;
  }

  function captureCardFlight(card, playerId = 0) {
    let source;
    if (playerId === 0) {
      source = [...el.hand.querySelectorAll('.card')].find(node => node.dataset.id === card.id);
    } else {
      source = $(`opp-${playerId}`)?.querySelector('.avatar');
    }
    if (!source) return null;
    const rect = source.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const node = playerId === 0 ? source.cloneNode(true) : createCardElement(card, true);
    node.removeAttribute('id');
    node.removeAttribute('data-id');
    node.setAttribute('aria-hidden', 'true');
    node.tabIndex = -1;
    node.disabled = true;
    return { node, from: rect };
  }

  function physicalFlightKeyframes(model, originX, originY, frames = 36) {
    return Array.from({ length: frames + 1 }, (_, index) => {
      const offset = index / frames;
      const point = model.sample(model.total * offset);
      return {
        offset,
        transform: `perspective(820px) translate3d(${(point.x - originX).toFixed(1)}px,${(point.y - originY).toFixed(1)}px,0) rotate(${point.angle.toFixed(1)}deg) rotateX(${point.tilt.toFixed(1)}deg) scale(${point.scale.toFixed(3)})`,
        easing: 'linear'
      };
    });
  }

  function animateCardFlight(flight) {
    if (!flight || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.CardPhysics) return false;
    const target = el.discard.querySelector('.card:last-child');
    if (!target || typeof flight.node.animate !== 'function') return false;
    const from = flight.from;
    const to = target.getBoundingClientRect();
    if (!to.width || !to.height) return false;
    const node = flight.node;
    const startAngle = Number.parseFloat(node.style.getPropertyValue('--tilt')) || 0;
    const stackAngle = [-5, 1, 4][Math.min(2, el.discard.children.length - 1)] || 1;
    const model = window.CardPhysics.createFlight({
      from: { x: from.left, y: from.top },
      to: { x: to.left, y: to.top },
      duration: lowPowerMode ? 0.44 : 0.52,
      arc: Math.min(94, Math.max(42, Math.abs(to.left - from.left) * .16)),
      drift: Math.max(-8, Math.min(8, (to.left - from.left) * .025)),
      angle: startAngle,
      landingAngle: stackAngle,
      spin: Math.max(-9, Math.min(9, (to.left - from.left) * .025))
    });
    node.classList.remove('playable', 'card-dragging');
    node.classList.add('card-flight');
    Object.assign(node.style, {
      position: 'fixed', left: `${from.left}px`, top: `${from.top}px`,
      width: `${from.width}px`, height: `${from.height}px`, margin: '0',
      transform: `translate3d(0,0,0) rotate(${startAngle}deg)`, transformOrigin: 'center center',
      transition: 'none', zIndex: '10000', pointerEvents: 'none', willChange: 'transform'
    });
    document.body.append(node);
    target.style.visibility = 'hidden';

    let landed = false;
    let safetyTimer = 0;
    const cleanup = () => {
      window.clearTimeout(safetyTimer);
      target.style.visibility = '';
      node.remove();
    };
    const animation = node.animate(physicalFlightKeyframes(model, from.left, from.top, lowPowerMode ? 24 : 40), {
      duration: model.total * 1000,
      easing: 'linear',
      fill: 'forwards'
    });
    animation.onfinish = () => {
      if (!landed) { landed = true; cardSound('land'); }
      cleanup();
    };
    safetyTimer = window.setTimeout(cleanup, model.total * 1000 + 1200);
    return true;
  }

  function animateOpeningDeal() {
    if (lowPowerMode || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.CardPhysics || typeof el.deck.animate !== 'function') return;
    const source = el.deck.getBoundingClientRect();
    if (!source.width || !source.height) return;
    [...el.hand.querySelectorAll('.card')].forEach((target, index) => {
      const destination = target.getBoundingClientRect();
      if (!destination.width || !destination.height) return;
      const cardBack = el.deck.cloneNode(true);
      cardBack.removeAttribute('id');
      cardBack.className = 'card back-card card-flight opening-card';
      cardBack.disabled = true;
      cardBack.tabIndex = -1;
      cardBack.setAttribute('aria-hidden', 'true');
      const startX = source.left - (index % 2) * 2;
      const startY = source.top - (index % 2) * 2;
      Object.assign(cardBack.style, {
        position: 'fixed', left: `${startX}px`, top: `${startY}px`,
        width: `${source.width}px`, height: `${source.height}px`, margin: '0',
        transform: 'translate3d(0,0,0) rotate(-6deg)', transformOrigin: 'center center',
        zIndex: String(10001 + index), pointerEvents: 'none', willChange: 'transform'
      });
      target.style.visibility = 'hidden';
      document.body.append(cardBack);
      const tilt = Number.parseFloat(target.style.getPropertyValue('--tilt')) || 0;
      const model = window.CardPhysics.createFlight({
        from: { x: startX, y: startY },
        to: { x: destination.left, y: destination.top },
        duration: .48,
        settle: .25,
        arc: Math.min(86, Math.max(38, Math.abs(destination.left - startX) * .12)),
        drift: (index - 3) * 1.15,
        angle: -6,
        landingAngle: tilt,
        spin: (index - 3) * 1.2
      });
      const delay = index * 42;
      let safetyTimer = 0;
      const cleanup = () => {
        window.clearTimeout(safetyTimer);
        target.style.visibility = '';
        cardBack.remove();
      };
      const animation = cardBack.animate(physicalFlightKeyframes(model, startX, startY, 28), {
        duration: model.total * 1000,
        delay,
        easing: 'linear',
        fill: 'forwards'
      });
      animation.onfinish = cleanup;
      safetyTimer = window.setTimeout(cleanup, delay + model.total * 1000 + 1200);
    });
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  function onlineSeat(localSeat) {
    return engine.players[localSeat]?.serverId ?? localSeat;
  }

  function applyOnlineSnapshot(snapshot) {
    if (!onlineSession || snapshot.roomId !== onlineSession.roomId) return;
    const previousStatus = onlineSession.status;
    const previousEvent = onlineSession.eventKey;
    onlineSession.status = snapshot.status;
    onlineActionPending = false;
    const viewer = snapshot.viewerSeat;
    const localSeat = serverSeat => (serverSeat - viewer + snapshot.players.length) % snapshot.players.length;
    engine.players = snapshot.players
      .slice()
      .sort((a, b) => localSeat(a.id) - localSeat(b.id))
      .map((player, index) => ({
        id: index,
        serverId: player.id,
        name: player.name,
        short: player.short,
        bot: player.bot,
        eliminated: player.eliminated,
        hand: player.id === viewer ? player.hand : Array.from({ length: player.handCount }, (_, hiddenIndex) => ({ id: `hidden-${player.id}-${hiddenIndex}`, color: 'hidden', value: 'hidden' }))
      }));
    engine.discard = snapshot.discard || [];
    engine.deck = Array(snapshot.deckCount || 0).fill(null);
    engine.current = localSeat(snapshot.current);
    engine.direction = snapshot.direction;
    engine.pending = snapshot.pending;
    engine.pendingLast = snapshot.pendingLast;
    engine.mustPlayCardId = snapshot.mustPlayCardId;
    engine.phase = snapshot.phase;
    engine.rouletteColor = snapshot.rouletteColor;
    engine.unoPending = snapshot.unoPending === null ? null : localSeat(snapshot.unoPending);
    engine.winner = snapshot.winner === null ? null : localSeat(snapshot.winner);
    engine.lastEvent = snapshot.lastEvent || { type: 'sync' };
    engine.outOfGame = [];
    opponentRenderSignature = null;
    el.roomStatus.innerHTML = `<i></i> রুম ${escapeHtml(onlineSession.roomId)}`;
    el.gameMode.textContent = 'বন্ধুর সাথে · ২ জন + ২ বট';
    $('newGameBtn').disabled = true;
    render();

    if (snapshot.status === 'waiting') {
      if (previousStatus !== 'waiting') {
        showWaitingRoom();
        showToast('বন্ধুর জন্য রুম তৈরি হয়েছে');
      }
      setStatus('বন্ধুর অপেক্ষায়…', `রুম কোড: ${onlineSession.roomId}`);
      return;
    }
    if (snapshot.status === 'started' && previousStatus !== 'started') {
      hideModal(true);
      showToast('বন্ধু যোগ দিয়েছে — খেলা শুরু!');
    }
    const event = snapshot.lastEvent || {};
    const eventKey = `${event.type || ''}:${event.playerId ?? ''}:${event.card?.id || ''}:${event.drawn ?? ''}:${snapshot.current}`;
    if (snapshot.status === 'started' && previousEvent && eventKey !== previousEvent && event.playerId !== undefined && event.playerId !== viewer && event.type !== 'start') {
      const actor = snapshot.players[event.playerId];
      if (event.type === 'play') showToast(`${actor?.name || 'প্রতিপক্ষ'} চাল দিয়েছে`);
      else if (event.type === 'draw' || event.type === 'penalty-draw') showToast(`${actor?.name || 'প্রতিপক্ষ'} কার্ড তুলেছে`);
      else if (event.type === 'elimination') showToast(`${actor?.name || 'একজন খেলোয়াড়'} বাদ পড়েছে`);
    }
    onlineSession.eventKey = eventKey;
    if (snapshot.status === 'started' && engine.phase === 'roulette-color' && engine.current === 0 && el.modal.hidden) openColorChoice(null, true);
    if (engine.winner !== null || engine.phase === 'over') showEndGame();
  }

  function attachOnlineSession(session) {
    if (onlineSession?.events) onlineSession.events.close();
    onlineSession = { ...session, events: null, status: null, eventKey: null };
    try { window.localStorage.setItem('unoNoMercyRoom', JSON.stringify({ roomId: session.roomId, token: session.token, seat: session.seat })); } catch (_) { /* Reconnect is optional. */ }
    if (!window.EventSource) {
      onlineSession = null;
      try { window.localStorage.removeItem('unoNoMercyRoom'); } catch (_) { /* Storage is optional. */ }
      el.roomStatus.innerHTML = '<i></i> অফলাইন গেম';
      $('newGameBtn').disabled = false;
      showToast('এই ব্রাউজারে live room connection নেই; offline গেম চলবে।');
      return;
    }
    const events = new window.EventSource(`/api/rooms/${encodeURIComponent(session.roomId)}/events?token=${encodeURIComponent(session.token)}`);
    onlineSession.events = events;
    events.onmessage = event => {
      try { applyOnlineSnapshot(JSON.parse(event.data)); }
      catch (_) { showToast('রুমের আপডেট পড়া যায়নি'); }
    };
    events.onerror = () => {
      if (!onlineReconnectNoticeShown) {
        onlineReconnectNoticeShown = true;
        showToast('সংযোগ বিচ্ছিন্ন — আবার যুক্ত হওয়ার চেষ্টা চলছে', 3500);
      }
    };
    events.onopen = () => { onlineReconnectNoticeShown = false; };
    el.roomStatus.innerHTML = `<i></i> রুম ${escapeHtml(session.roomId)}`;
    $('onlineBtn').setAttribute('aria-label', `অনলাইন রুম ${session.roomId} এর অপশন`);
  }

  async function sendOnlineAction(action, values = {}) {
    if (!onlineSession || onlineSession.status !== 'started' || onlineActionPending) return false;
    onlineActionPending = true;
    render();
    try {
      const { soundValue, ...payload } = values;
      const response = await window.fetch(`/api/rooms/${encodeURIComponent(onlineSession.roomId)}/action`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: onlineSession.token, action, ...payload })
      });
      const result = await window.GameApi.readResponse(response);
      if (result.state) applyOnlineSnapshot(result.state);
      if (action === 'play') cardSound('play', soundValue || '');
      if (action === 'draw') cardSound('draw');
      if (action === 'uno') beep(600);
      return true;
    } catch (error) {
      onlineActionPending = false;
      render();
      showToast(window.GameApi.friendlyError(error));
      return false;
    }
  }

  function showWaitingRoom() {
    showModal(`<div class="room-invite"><span class="room-kicker">PRIVATE ROOM</span><h2>বন্ধুর অপেক্ষায়</h2><p>এই ৬ অক্ষরের কোডটি বন্ধুকে পাঠাও। সে যোগ দিলেই খেলা শুরু হবে—আর সঙ্গে থাকবে ২টি কম্পিউটার বট।</p><div class="invite-code" id="inviteCode">${escapeHtml(onlineSession.roomId)}</div><div class="room-actions"><button class="modal-action" id="copyRoomCode">কোড কপি</button><button class="choice-button" id="leaveRoom">রুম ছাড়ো</button></div><small class="room-secure-note">রুম চালু রাখতে এই ট্যাব খোলা রাখো।</small></div>`);
    $('copyRoomCode').addEventListener('click', async () => {
      try {
        await window.navigator.clipboard.writeText(onlineSession.roomId);
        showToast('রুম কোড কপি হয়েছে');
      } catch (_) {
        showToast(`বন্ধুকে এই কোড দাও: ${onlineSession.roomId}`, 4200);
      }
    });
    $('leaveRoom').addEventListener('click', leaveOnlineRoom);
  }

  function openOnlineMenu() {
    if (onlineSession) {
      showModal(`<div class="room-invite"><span class="room-kicker">ONLINE MATCH</span><h2>রুম ${escapeHtml(onlineSession.roomId)}</h2><p>${onlineSession.status === 'started' ? 'তুমি বন্ধুর সঙ্গে ২টি বটের বিপক্ষে খেলছো।' : 'বন্ধু যোগ দিলেই খেলা শুরু হবে।'}</p><div class="invite-code">${escapeHtml(onlineSession.roomId)}</div><div class="room-actions"><button class="modal-action" id="copyRoomCode">কোড কপি</button><button class="choice-button" id="leaveRoom">রুম ছাড়ো</button></div></div>`);
      $('copyRoomCode').addEventListener('click', async () => {
        try { await window.navigator.clipboard.writeText(onlineSession.roomId); showToast('রুম কোড কপি হয়েছে'); }
        catch (_) { showToast(`বন্ধুকে এই কোড দাও: ${onlineSession.roomId}`, 4200); }
      });
      $('leaveRoom').addEventListener('click', leaveOnlineRoom);
      return;
    }
    showModal(`<div class="room-invite"><span class="room-kicker">ONLINE MULTIPLAYER</span><h2>বন্ধুর সাথে খেলো</h2><p>একজন রুম তৈরি করো, বন্ধু কোড দিয়ে যোগ দিক। দুজন মানুষ আর ২টি বট মিলে খেলবে।</p>${window.GameApi.staticHostingNotice(window.location?.hostname || "")}<label class="room-field">তোমার নাম<input id="roomPlayerName" maxlength="18" value="খেলোয়াড়" autocomplete="nickname"></label><button class="modal-action room-create" id="createRoom">নতুন রুম তৈরি করো</button><div class="room-divider"><span>অথবা রুমে যোগ দাও</span></div><label class="room-field">রুম কোড<input id="roomCodeInput" maxlength="6" placeholder="যেমন A1B2C3" autocomplete="off" autocapitalize="characters"></label><button class="choice-button room-join" id="joinRoom">বন্ধুর রুমে যোগ দাও</button><p class="room-error" id="roomError" role="status"></p></div>`);
    $('createRoom').addEventListener('click', () => createOnlineRoom());
    $('joinRoom').addEventListener('click', () => joinOnlineRoom());
    $('roomCodeInput').addEventListener('input', event => { event.target.value = event.target.value.toUpperCase().replace(/[^A-F0-9]/g, '').slice(0, 6); });
    $('roomCodeInput').addEventListener('keydown', event => { if (event.key === 'Enter') joinOnlineRoom(); });
  }

  async function createOnlineRoom() {
    const name = $('roomPlayerName').value.trim();
    const button = $('createRoom');
    button.disabled = true;
    button.textContent = 'রুম তৈরি হচ্ছে…';
    try {
      const response = await window.fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
      const result = await window.GameApi.readResponse(response);
      hideModal(true);
      attachOnlineSession(result);
    } catch (error) {
      $('roomError').textContent = window.GameApi.friendlyError(error);
      button.disabled = false;
      button.textContent = 'নতুন রুম তৈরি করো';
    }
  }

  async function joinOnlineRoom() {
    const code = $('roomCodeInput').value.trim().toUpperCase();
    const name = $('roomPlayerName').value.trim();
    const button = $('joinRoom');
    if (code.length !== 6) { $('roomError').textContent = '৬ অক্ষরের রুম কোড লিখো।'; return; }
    button.disabled = true;
    button.textContent = 'রুমে যোগ হচ্ছে…';
    try {
      const response = await window.fetch(`/api/rooms/${encodeURIComponent(code)}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
      const result = await window.GameApi.readResponse(response);
      hideModal(true);
      attachOnlineSession(result);
    } catch (error) {
      $('roomError').textContent = window.GameApi.friendlyError(error);
      button.disabled = false;
      button.textContent = 'বন্ধুর রুমে যোগ দাও';
    }
  }

  function leaveOnlineRoom() {
    if (onlineSession?.events) onlineSession.events.close();
    onlineSession = null;
    onlineActionPending = false;
    try { window.localStorage.removeItem('unoNoMercyRoom'); } catch (_) { /* Ignore unavailable storage. */ }
    el.roomStatus.innerHTML = '<i></i> অফলাইন গেম';
    el.gameMode.textContent = 'একজন খেলোয়াড় · ৩ জন প্রতিদ্বন্দ্বী';
    $('newGameBtn').disabled = false;
    $('onlineBtn').setAttribute('aria-label', 'বন্ধুর সঙ্গে অনলাইনে খেলুন');
    startGame();
  }

  function restoreOnlineRoom() {
    try {
      const saved = JSON.parse(window.localStorage.getItem('unoNoMercyRoom') || 'null');
      if (saved && /^[A-F0-9]{6}$/.test(saved.roomId) && saved.token) {
        attachOnlineSession(saved);
        return true;
      }
    } catch (_) { /* Start an offline game when reconnect details are unavailable. */ }
    return false;
  }

  function render() {
    renderOpponents();
    renderDiscard();
    renderHand();
    const human = engine.players[0];
    const humanTurn = isHumanTurn() && engine.phase === 'turn';
    const playable = engine.legalCards(0).length > 0;
    el.deckCount.textContent = engine.deck.length.toLocaleString('bn-BD');
    el.count.textContent = human.hand.length.toLocaleString('bn-BD');
    el.playerCount.textContent = `${human.hand.length.toLocaleString('bn-BD')}টি কার্ড`;
    el.direction.textContent = engine.direction === 1 ? '↻' : '↺';
    el.turn.textContent = onlineSession?.status === 'waiting'
      ? `রুম ${onlineSession.roomId} · বন্ধুর অপেক্ষা`
      : engine.phase === 'roulette-color' ? `${engine.players[engine.current].name}-এর কালার রুলেট` : `${engine.players[engine.current].name}-এর পালা`;
    el.youTurn.textContent = onlineSession?.status === 'waiting' ? 'বন্ধু আসছে' : humanTurn ? 'তোমার পালা' : (engine.current === 0 ? 'রং বেছে নাও' : 'অপেক্ষা');
    el.indicator.classList.toggle('active', engine.current === 0 && engine.phase !== 'over');
    document.querySelector('.player-badge').classList.toggle('player-current', engine.current === 0 && engine.phase !== 'over');
    el.drawText.textContent = engine.pending ? `${engine.pending.toLocaleString('bn-BD')}টি তুলো` : 'কার্ড তুলো';
    el.drawBtn.disabled = !humanTurn || (engine.pending === 0 && playable);
    el.deck.disabled = el.drawBtn.disabled;
    el.sortBtn.disabled = engine.phase === 'over';
    el.unoBtn.disabled = engine.unoPending !== 0 || onlineActionPending || (onlineSession && onlineSession.status !== 'started');
    el.unoBtn.setAttribute('aria-label', engine.unoPending === 0 ? 'UNO বলো' : 'UNO এখন বলা যাবে না');
    el.hint.textContent = onlineSession?.status === 'waiting'
      ? `বন্ধুকে রুম কোড ${onlineSession.roomId} পাঠাও`
      : engine.phase === 'roulette-color'
      ? (engine.current === 0 ? 'একটি রং বেছে নাও' : 'প্রতিপক্ষ রং বেছে ড্র করছে')
      : engine.pending
        ? `ড্র জমেছে +${engine.pending} — সমান বা বড় ড্র কার্ড খেলো, অথবা তুলে নাও`
        : engine.mustPlayCardId
          ? 'তোলা কার্ডটি এখন খেলতেই হবে'
          : humanTurn
            ? (playable ? 'চাপো বা কার্ড টেনে খেলো' : 'কোনো কার্ড মেলেনি — ড্র পাইল চাপো')
            : 'প্রতিপক্ষ খেলছে…';
    if (human.hand.length > 8) el.hint.textContent = 'কার্ড দেখতে পাশে টেনে নাও →';
    if (engine.pending) {
      el.toast.hidden = false;
      el.toast.textContent = `ড্র পেনাল্টি +${engine.pending}`;
    } else {
      el.toast.hidden = true;
    }
    if (onlineSession?.status === 'waiting') {
      setStatus('বন্ধুর অপেক্ষায়…', `রুম কোড ${onlineSession.roomId} শেয়ার করো`);
    } else if (engine.phase === 'roulette-color') {
      setStatus(engine.current === 0 ? 'কালার রুলেট!' : 'কালার রুলেট চলছে…', engine.current === 0 ? 'একটি রং বেছে নাও' : 'পরের খেলোয়াড় রং বেছে ড্র করছে');
    } else if (engine.pending) {
      setStatus(humanTurn ? `${engine.pending}টি ড্র জমেছে` : 'ড্র কার্ড জমছে…', 'সমান বা বেশি মানের ড্র কার্ড দিয়ে ঠেকাও');
    } else if (humanTurn) {
      setStatus(engine.mustPlayCardId ? 'তোলা কার্ডটি খেলো' : playable ? 'একটি কার্ড বেছে নাও' : 'কার্ড তুলতে হবে', 'রং, সংখ্যা বা চিহ্ন মিলিয়ে খেলো');
    } else if (engine.phase !== 'over') {
      setStatus(`${engine.players[engine.current].name} ভাবছে…`, '');
    }
  }

  function setStatus(main, sub) {
    el.status.textContent = main;
    el.sub.textContent = sub;
  }

  function showModal(content, { locked = false } = {}) {
    modalLocked = locked;
    el.content.innerHTML = content;
    el.modal.hidden = false;
    el.modalClose.hidden = locked;
    el.modal.dataset.locked = locked ? 'true' : 'false';
    const firstAction = el.content.querySelector('button:not([disabled])');
    (firstAction || el.modalClose).focus({ preventScroll: true });
  }

  function hideModal(force = false) {
    if (modalLocked && !force) return;
    modalLocked = false;
    el.modal.hidden = true;
    el.modalClose.hidden = false;
    el.modal.dataset.locked = 'false';
  }

  function openColorChoice(cardId, roulette = false) {
    const title = roulette ? 'রং বলো' : 'পরের রং বেছে নাও';
    const description = roulette
      ? 'এই রং না পাওয়া পর্যন্ত তোমাকে ড্র করতে হবে।'
      : 'ওয়াইল্ড কার্ডের জন্য রং ঘোষণা করো।';
    showModal(`<h2>${title}</h2><p>${description}</p><div class="choice-row">${COLORS.map(color =>
      `<button class="choice-button" data-color="${color}"><span class="choice-avatar" style="background:var(${COLOR_VARS[color]})"></span>${COLOR_NAMES[color]}</button>`
    ).join('')}</div>`, { locked: true });
    el.content.querySelectorAll('[data-color]').forEach(button => {
      button.addEventListener('click', async () => {
        if (onlineSession) {
          const values = roulette
            ? { color: button.dataset.color }
            : { cardId, options: { color: button.dataset.color }, soundValue: engine.players[0].hand.find(card => card.id === cardId)?.value };
          if (await sendOnlineAction(roulette ? 'roulette' : 'play', values)) hideModal(true);
          return;
        }
        const flight = roulette ? null : captureCardFlight(engine.players[0].hand.find(card => card.id === cardId), 0);
        const result = roulette
          ? engine.chooseRouletteColor(button.dataset.color, 0)
          : engine.playCard(cardId, { color: button.dataset.color });
        if (!result.ok) {
          showToast('এই চালটি এখন দেওয়া যাচ্ছে না');
          return;
        }
        hideModal(true);
        if (roulette) cardSound('draw');
        else cardSound('play', result.event?.card?.value);
        afterAction(roulette ? `কালার রুলেটে ${result.drawn}টি কার্ড তুলেছো` : 'কার্ড খেলেছো', flight);
      });
    });
  }

  function openSwapChoice(cardId) {
    const choices = engine.players.filter(player => player.id !== 0 && !player.eliminated);
    showModal(`<h2>কার সঙ্গে হাত বদলাবে?</h2><p>৭ খেলেছো—একজন প্রতিদ্বন্দ্বীকে বেছে নাও।</p><div class="choice-row">${choices.map(player =>
      `<button class="choice-button" data-player="${player.id}"><span class="choice-avatar bot-${player.id}">${player.short}</span>${player.name} · ${player.hand.length}টি</button>`
    ).join('')}</div>`, { locked: true });
    el.content.querySelectorAll('[data-player]').forEach(button => {
      button.addEventListener('click', async () => {
        const targetSeat = Number(button.dataset.player);
        if (onlineSession) {
          if (await sendOnlineAction('play', { cardId, options: { swapWith: onlineSeat(targetSeat) }, soundValue: '7' })) hideModal(true);
          return;
        }
        const flight = captureCardFlight(engine.players[0].hand.find(card => card.id === cardId), 0);
        const result = engine.playCard(cardId, { swapWith: targetSeat });
        if (!result.ok) {
          showToast('এই খেলোয়াড়ের সঙ্গে হাত বদলানো যাচ্ছে না');
          return;
        }
        hideModal(true);
        cardSound('play', '7');
        afterAction(`${engine.players[0].name} ${engine.players[targetSeat].name}-এর সঙ্গে হাত বদলেছে`, flight);
      });
    });
  }

  function playHumanCard(cardId) {
    if (!isHumanTurn() || engine.phase !== 'turn') return;
    if (engine.unoPending === 0) {
      showToast('আগে UNO বলো!');
      return;
    }
    const card = engine.players[0].hand.find(item => item.id === cardId);
    if (!card || !engine.canPlay(card, 0)) {
      showToast('এই কার্ডটি এখন খেলা যাবে না');
      return;
    }
    if (card.value === '7') {
      openSwapChoice(cardId);
      return;
    }
    if (['wild', 'draw6', 'draw10', 'wildreverse4'].includes(card.value)) {
      openColorChoice(cardId);
      return;
    }
    if (onlineSession) {
      sendOnlineAction('play', { cardId, options: {}, soundValue: card.value });
      return;
    }
    const flight = captureCardFlight(card, 0);
    const result = engine.playCard(cardId);
    if (!result.ok) {
      showToast(result.error === 'must-call-uno' ? 'আগে UNO বলো!' : 'এই কার্ডটি এখন খেলা যাবে না');
      return;
    }
    cardSound('play', card.value);
    afterAction(eventMessage(result.event), flight);
  }

  function eventMessage(event) {
    if (!event) return 'চাল দেওয়া হয়েছে';
    if (event.type === 'rotate') return 'সবাই হাত ঘোরাও!';
    if (event.card && event.card.value === 'discardall') return `${event.discarded}টি কার্ড ফেলে দিয়েছো`;
    if (event.swappedWith !== undefined) return `${engine.players[event.swappedWith].name}-এর সঙ্গে হাত বদল!`;
    if (event.unoCalled) return 'UNO!';
    return 'কার্ড খেলেছো';
  }

  function drawAction() {
    if (!isHumanTurn() || engine.phase !== 'turn') return;
    if (onlineSession) {
      sendOnlineAction('draw');
      return;
    }
    let result;
    if (engine.pending) {
      result = engine.drawPenalty(0);
      if (result.ok) {
        cardSound('draw');
        afterAction(`${result.drawn}টি কার্ড তুলেছো`);
      } else if (result.error === 'must-call-uno') {
        showToast('আগে UNO বলো!');
      }
      return;
    }
    result = engine.drawPowerCard(0);
    if (!result.ok) {
      showToast(result.error === 'must-call-uno' ? 'আগে UNO বলো!' : result.error === 'playable-card-in-hand' ? 'তোমার হাতে খেলার মতো কার্ড আছে' : 'এখন কার্ড তোলা যাচ্ছে না');
      return;
    }
    cardSound('draw');
    if (result.playableCard) {
      const amount = engine.drawPower(result.playableCard);
      afterAction(result.playableCard.color === 'wild' ? `+${amount} পেয়েছো—রং বেছে খেলো` : `+${amount} পেয়েছো—এখন খেলো`);
    } else {
      afterAction(result.drawn ? `${result.drawn}টি কার্ড তুলেছো` : 'ড্র পাইল শেষ');
    }
  }

  function chooseBotColor(player) {
    const counts = Object.fromEntries(COLORS.map(color => [color, 0]));
    player.hand.forEach(card => { if (counts[card.color] !== undefined) counts[card.color] += 1; });
    return COLORS.reduce((best, color) => counts[color] > counts[best] ? color : best, COLORS[0]);
  }

  function chooseBotCard(cards, player) {
    const score = card => {
      let value = ({ draw10: 10, draw6: 9, wildreverse4: 8, draw4: 7, draw2: 6, skipall: 5, skip: 4, reverse: 3, discardall: 2, '7': 1, '0': 0 })[card.value] ?? 0;
      if (card.value === 'discardall') value += player.hand.filter(item => item.color === card.color).length;
      return value;
    };
    return [...cards].sort((a, b) => score(b) - score(a))[0];
  }

  function botPlay(card, player) {
    const options = {};
    if (['wild', 'draw6', 'draw10', 'wildreverse4'].includes(card.value)) options.color = chooseBotColor(player);
    if (card.value === '7') {
      const target = engine.players
        .filter(item => item.id !== player.id && !item.eliminated)
        .sort((a, b) => b.hand.length - a.hand.length)[0];
      if (!target) return;
      options.swapWith = target.id;
    }
    const flight = captureCardFlight(card, player.id);
    const result = engine.playCard(card.id, options);
    if (result.ok) {
      cardSound('play', card.value);
      afterAction(`${player.name} চাল দিয়েছে`, flight);
    }
  }

  function scheduleTurn(delay = 350) {
    if (onlineSession) return;
    window.clearTimeout(botTimer);
    if (engine.winner || engine.phase === 'over') {
      showEndGame();
      return;
    }
    if (engine.current === 0 && engine.phase === 'roulette-color') {
      openColorChoice(null, true);
      return;
    }
    if (engine.current === 0 && engine.unoPending === 0) {
      const catcher = engine.activePlayers.find(player => player.bot);
      if (catcher) {
        botTimer = window.setTimeout(() => catchHumanUno(catcher), 1900);
      }
      return;
    }
    if (engine.players[engine.current].bot) {
      const grace = engine.unoPending === 0 ? 1900 : delay;
      botTimer = window.setTimeout(runBotTurn, grace);
    }
  }

  function catchHumanUno(catcher) {
    if (engine.unoPending !== 0 || engine.winner) return;
    const result = engine.catchUno(catcher.id);
    if (!result.ok) return;
    render();
    showToast('UNO বলতে ভুলেছো — প্রতিপক্ষ +২ দিল!');
    if (engine.winner) showEndGame();
    else scheduleTurn(320);
  }

  function runBotTurn() {
    if (engine.winner || engine.phase === 'over') return;
    const player = engine.players[engine.current];
    if (!player || !player.bot || player.eliminated) return;
    if (engine.unoPending !== null && engine.unoPending !== player.id) {
      const caught = engine.catchUno(player.id);
      if (caught.ok) {
        showToast(`${engine.players[caught.playerId].name} UNO বলতে ভুলেছে — +২!`);
        if (engine.winner) { render(); showEndGame(); return; }
      }
    }
    if (engine.phase === 'roulette-color') {
      const color = chooseBotColor(player);
      const result = engine.chooseRouletteColor(color, player.id);
      if (result.ok) afterAction(`${player.name} কালার রুলেটে ${result.drawn}টি তুলেছে`);
      return;
    }
    if (engine.pending) {
      const stack = engine.legalCards(player.id);
      if (stack.length) {
        botPlay(chooseBotCard(stack, player), player);
      } else {
        const result = engine.drawPenalty(player.id);
        if (result.ok) afterAction(`${player.name} ${result.drawn}টি তুলেছে`);
      }
      return;
    }
    let playable = engine.legalCards(player.id);
    if (!playable.length) {
      const drawn = engine.drawUntilPlayable(player.id);
      if (!drawn.ok || !drawn.playableCard) {
        afterAction(`${player.name} কার্ড তুলেছে`);
        return;
      }
      playable = [drawn.playableCard];
    }
    botPlay(chooseBotCard(playable, player), player);
  }

  function afterAction(message, flight = null) {
    window.clearTimeout(botTimer);
    render();
    const animating = animateCardFlight(flight);
    if (engine.winner !== null || engine.phase === 'over') {
      if (animating) window.setTimeout(showEndGame, 360);
      else showEndGame();
      return;
    }
    if (engine.unoPending === 0) showToast('একটি কার্ড বাকি — UNO বলো!', 3200);
    else if (message) showToast(message);
    scheduleTurn(engine.unoPending === 0 ? 1900 : (animating ? 380 : 350));
  }

  function showEndGame() {
    const winner = engine.winner === null ? null : engine.players[engine.winner];
    const didWin = winner && winner.id === 0;
    const actionLabel = onlineSession ? 'রুম ছেড়ে বের হও' : 'আবার খেলি';
    const nextText = onlineSession ? 'নতুন ম্যাচের জন্য নতুন রুম তৈরি করো।' : 'আরেক রাউন্ড খেলবে?';
    showModal(`<h2 class="end-title">${didWin ? 'তুমি জিতেছো!' : winner ? `${winner.name} জিতেছে!` : 'গেম শেষ'}</h2><p>${didWin ? 'দারুণ চাল! প্রতিপক্ষদের হারিয়ে দিয়েছো।' : winner ? `${winner.name} সবার শেষে টিকে গেছে।` : 'সব খেলোয়াড় বাদ পড়েছে।'}<br><span class="muted">${nextText}</span></p><button class="modal-action" id="againBtn">${actionLabel}</button>`, { locked: false });
    $('againBtn').addEventListener('click', onlineSession ? leaveOnlineRoom : startGame);
  }

  function startGame() {
    window.clearTimeout(botTimer);
    hideModal(true);
    engine.newGame();
    opponentRenderSignature = null;
    handRenderSignature = null;
    handLayoutSignature = null;
    el.hand.replaceChildren();
    el.discard.replaceChildren();
    render();
    animateOpeningDeal();
    setStatus('একটি কার্ড বেছে নাও', 'রং, সংখ্যা বা চিহ্ন মিলিয়ে খেলো');
    showToast('গেম শুরু! তোমার চাল—');
  }

  function sortHand() {
    const order = { red: 0, blue: 1, green: 2, yellow: 3, wild: 4 };
    engine.players[0].hand.sort((a, b) => order[a.color] - order[b.color] || (Number(a.value) - Number(b.value)) || a.value.localeCompare(b.value));
    renderHand();
    showToast('কার্ডগুলো রং অনুযায়ী সাজানো হয়েছে');
  }

  function showRules() {
    showModal(`<h2>খেলার নিয়ম</h2><p><b>লক্ষ্য:</b> আগে হাতের কার্ড শেষ করো, অথবা শেষ জীবিত খেলোয়াড় থাকো। রং, সংখ্যা বা চিহ্ন মিলিয়ে একটি কার্ড খেলো। হাতে এক কার্ড হলে UNO বলো—পরের খেলোয়াড় শুরু করার আগে ধরা পড়লে +২ তুলবে।</p><p><b>ড্র:</b> সাধারণ পালায় হাতে খেলার কার্ড না থাকলে কার্ড তুললে +৪, +৬ বা +১০-এর একটি ড্র-কার্ড পাবে; সেটি সঙ্গে সঙ্গে খেলতে হবে। জমা ড্র-পেনাল্টি ও কালার রুলেটের ড্র স্বাভাবিক নিয়মে চলবে। ড্র-কার্ডে সমান বা বেশি মানের ড্র কার্ড চাপাও; কেউ না পারলে পুরো জমা তুলে পালা হারায়।</p><p><b>বিশেষ চাল:</b> ৭ = একজনের সঙ্গে হাত বদল; ০ = সবাই দিক অনুযায়ী হাত ঘোরাও; Skip Everyone = আবার তোমার চাল; Discard All = একই রঙের সব কার্ড ফেলে দাও, বাড়তি কার্ডগুলো এর নিচে যাবে। দুই খেলোয়াড়ে Reverse, Skip-এর মতো কাজ করে।</p><p><b>Wild Color Roulette:</b> পরের খেলোয়াড় রং বেছে ড্র পাইল থেকে একে একে কার্ড তোলে; Wild কার্ড গোনা হয় না। ঘোষিত রং পেলে সব তোলা কার্ড হাতে রেখে পালা হারায়। দুই খেলোয়াড় বাকি থাকলে Wild Reverse +4 খেলোয়াড়কে নিজের দিকে +৪ টানে; stack করে বিপক্ষকে ফেরত পাঠানো যায়। হাতে ২৫ কার্ড হলেই বাদ।</p><button class="modal-action" id="gotIt">বুঝেছি</button>`);
    $('gotIt').addEventListener('click', () => hideModal());
  }

  $('drawBtn').addEventListener('click', drawAction);
  el.deck.addEventListener('click', drawAction);
  $('onlineBtn').addEventListener('click', openOnlineMenu);
  el.sortBtn.addEventListener('click', sortHand);
  $('newGameBtn').addEventListener('click', () => {
    if (window.confirm('নতুন গেম শুরু করবে? বর্তমান গেম হারিয়ে যাবে।')) startGame();
  });
  $('rulesBtn').addEventListener('click', showRules);
  const soundButton = $('soundBtn');
  soundButton.textContent = soundOn ? '♫' : '♪';
  soundButton.setAttribute('aria-pressed', String(soundOn));
  soundButton.addEventListener('click', () => {
    soundOn = !soundOn;
    soundButton.textContent = soundOn ? '♫' : '♪';
    soundButton.setAttribute('aria-pressed', String(soundOn));
    try { window.localStorage.setItem('unoNoMercySound', soundOn ? 'on' : 'off'); } catch (_) { /* Audio preference is optional. */ }
    showToast(soundOn ? 'সাউন্ড চালু' : 'সাউন্ড বন্ধ');
    beep(600);
  });
  el.unoBtn.addEventListener('click', () => {
    if (onlineSession) {
      sendOnlineAction('uno');
      return;
    }
    if (engine.callUno(0)) {
      window.clearTimeout(botTimer);
      render();
      showToast('UNO! ঠিক সময়ে বলেছো');
      scheduleTurn(350);
    }
  });
  el.modalClose.addEventListener('click', () => hideModal());
  el.modal.addEventListener('click', event => {
    if (event.target === el.modal) hideModal();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      hideModal();
      return;
    }
    if (el.modal.hidden || event.key !== 'Tab') return;
    const focusable = [...el.modal.querySelectorAll('button:not([disabled]):not([hidden])')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  if (!restoreOnlineRoom()) startGame();
})();
