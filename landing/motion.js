// Motion and interaction for the landing page. Buying works without any of this.
(() => {
  const $ = (id) => document.getElementById(id);
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Runs a drawing loop only while its element is on screen and the tab is open.
  function whileVisible(element, draw) {
    let visible = false;
    let frame = 0;
    const loop = (now) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    const update = () => {
      cancelAnimationFrame(frame);
      if (visible && !document.hidden && !calm.matches) frame = requestAnimationFrame(loop);
    };
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    }).observe(element);
    document.addEventListener("visibilitychange", update);
    calm.addEventListener("change", update);
  }

  // Sections drift in once as they are reached.
  const drifting = document.querySelectorAll("main h2, .chips, .answer, .lead, .covers li, .body-map, .steps li, .tilt, blockquote, #healer-list, .card, details");
  const drift = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      target.classList.add("on");
      drift.unobserve(target);
    }
  }, { rootMargin: "0px 0px -8% 0px" });
  for (const element of drifting) {
    element.classList.add("drift");
    if (element.matches("li, details")) element.style.setProperty("--i", [...element.parentElement.children].indexOf(element));
    drift.observe(element);
  }
  document.documentElement.classList.add("motion");

  // First screen: golden sparks rise from between the hands and lean towards the pointer.
  const scene = $("scene");
  const canvas = $("sparks");
  const paint = canvas.getContext("2d");
  const hands = { x: 0, y: 0 };
  const pointer = { x: 0, y: 0, pull: 0 };
  let width = 0;
  let height = 0;
  const glow = document.createElement("canvas");
  glow.width = glow.height = 32;
  const glowPaint = glow.getContext("2d");
  const gradient = glowPaint.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, "rgba(255,248,222,1)");
  gradient.addColorStop(0.3, "rgba(255,214,128,.8)");
  gradient.addColorStop(1, "rgba(247,180,60,0)");
  glowPaint.fillStyle = gradient;
  glowPaint.fillRect(0, 0, 32, 32);

  new ResizeObserver(() => {
    width = scene.clientWidth;
    height = scene.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * scale;
    canvas.height = height * scale;
    paint.setTransform(scale, 0, 0, scale, 0, 0);
    // Where the light between the hands falls once the photo is cropped to fit.
    const zoom = Math.max((width * 1.08) / 993, (height * 1.08) / 579);
    hands.x = width / 2 - 0.012 * 993 * zoom;
    hands.y = height * -0.04 + (height * 1.08 - 579 * zoom) * 0.45 + 0.5 * 579 * zoom;
    scene.style.setProperty("--hx", `${hands.x}px`);
    scene.style.setProperty("--hy", `${hands.y}px`);
  }).observe(scene);

  const spark = (life = 0) => ({
    x: (Math.random() - 0.5) * 70, y: Math.random() * 40, life,
    speed: 0.0022 + Math.random() * 0.003, size: 3 + Math.random() * 11, sway: Math.random() * 6.28, spread: (Math.random() - 0.5) * 1.6,
  });
  const sparks = Array.from({ length: 54 }, () => spark(Math.random()));
  whileVisible(scene, (now) => {
    paint.clearRect(0, 0, width, height);
    paint.globalCompositeOperation = "lighter";
    pointer.pull *= 0.985;
    sparks.forEach((item, index) => {
      item.life += item.speed;
      if (item.life >= 1) sparks[index] = item = spark();
      const rise = item.life * height * 0.62;
      let x = hands.x + item.x + item.spread * rise * 0.55 + Math.sin(now / 900 + item.sway) * 12;
      let y = hands.y + item.y - rise;
      x += (pointer.x - x) * pointer.pull * item.life * 0.5;
      y += (pointer.y - y) * pointer.pull * item.life * 0.5;
      paint.globalAlpha = Math.sin(item.life * Math.PI) * 0.9;
      paint.drawImage(glow, x - item.size, y - item.size, item.size * 2, item.size * 2);
    });
  });
  document.querySelector("header").addEventListener("pointermove", (event) => {
    if (calm.matches) return;
    const box = scene.getBoundingClientRect();
    Object.assign(pointer, { x: event.clientX - box.left, y: event.clientY - box.top, pull: 1 });
    scene.style.setProperty("--px", `${(0.5 - event.clientX / window.innerWidth) * 22}px`);
    scene.style.setProperty("--py", `${(0.5 - event.clientY / window.innerHeight) * 16}px`);
  });

  // The breathing lotus.
  const angles = [-78, 78, -58, 58, -39, 39, -20, 20, 0];
  const petals = angles.map((angle, index) => {
    const petal = document.createElementNS("http://www.w3.org/2000/svg", "path");
    petal.setAttribute("d", "M0 20C-42-18-34-92 0-138C34-92 42-18 0 20Z");
    petal.setAttribute("fill", "url(#p)");
    petal.setAttribute("opacity", String(0.62 + index * 0.045));
    $("petals").append(petal);
    return petal;
  });
  function bloom(open, seconds) {
    $("lotus").style.setProperty("--t", `${seconds}s`);
    $("lotus").style.setProperty("--s", String(0.55 + open * 0.6));
    petals.forEach((petal, index) => {
      petal.style.transform = `rotate(${angles[index] * (0.22 + open * 0.78)}deg) scale(${0.8 + open * 0.2})`;
    });
  }
  bloom(0.55, 0);
  const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  $("breath-start").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.style.visibility = "hidden";
    $("phase").textContent = "Settle in";
    bloom(0, 2);
    await wait(2);
    for (let breath = 0; breath < 3; breath += 1) {
      $("phase").textContent = "Breathe in";
      bloom(1, 4);
      await wait(4);
      $("phase").textContent = "And slowly out";
      bloom(0, 6);
      await wait(6);
    }
    bloom(0.7, 3);
    $("phase").textContent = "Lovely. Carry that calm with you.";
    button.textContent = "Breathe again";
    button.disabled = false;
    button.style.visibility = "";
  });

  // "Tap what sounds like you".
  const chips = [
    "I want to learn Reiki for myself", "I’d like more quiet time in my day", "I’m a complete beginner",
    "I want to learn from home", "I’m not sure where to place my hands", "I wonder what an attunement is",
    "Random videos left me confused", "I’d like to learn in Kannada", "I want to practise on my own afterwards",
  ];
  $("chips").append(...chips.map((label) => {
    const chip = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    chip.setAttribute("aria-pressed", "false");
    chip.addEventListener("click", () => {
      chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"));
      const count = $("chips").querySelectorAll('[aria-pressed="true"]').length;
      $("answer").textContent = !count ? "Choose as many as you like."
        : count < 3 ? "Level 1 is a good place to begin." : "Level 1 was made for exactly this.";
    });
    return chip;
  }));

  // Hand positions: the arms glide to the chosen place, and move on by themselves until someone chooses.
  // Each is [elbow distance from the middle, elbow height, hand height, hand angle].
  const places = [
    ["Eyes and forehead", [104, 226, 98, -62]], ["Heart", [108, 306, 228, -24]],
    ["Upper belly", [110, 322, 290, -8]], ["Lower belly", [108, 330, 352, 14]],
  ];
  let pose = places[1][1];
  let moving = 0;
  function drawPose([reach, elbow, hand, angle]) {
    const tilt = (angle * Math.PI) / 180;
    const wrist = [30 + 24 * Math.cos(tilt), hand - 24 * Math.sin(tilt)];
    for (const [side, sign] of [["l", -1], ["r", 1]]) {
      $(`arm-${side}`).setAttribute("d", `M${190 + sign * 62} 212L${190 + sign * reach} ${elbow}L${190 + sign * (wrist[0] + 8)} ${wrist[1] + 3}`);
      $(`hand-${side}`).setAttribute("transform", `translate(${190 + sign * 30} ${hand}) scale(${-sign} 1) rotate(${angle})`);
    }
    $("spot").setAttribute("cy", hand);
  }
  function glideTo(target) {
    const from = pose;
    const start = performance.now();
    cancelAnimationFrame(moving);
    const step = (now) => {
      const part = calm.matches ? 1 : Math.min(Math.max(now - start, 0) / 1100, 1);
      const ease = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
      pose = from.map((value, index) => value + (target[index] - value) * ease);
      drawPose(pose);
      if (part < 1) moving = requestAnimationFrame(step);
    };
    step(start);
  }
  const buttons = places.map(([label, target]) => {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    button.select = () => {
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      glideTo(target);
    };
    button.addEventListener("click", () => {
      chosen = true;
      button.select();
    });
    return button;
  });
  let chosen = false;
  let place = 1;
  let changed = 0;
  $("spots").append(...buttons);
  buttons.forEach((button, index) => button.setAttribute("aria-pressed", String(index === 1)));
  drawPose(pose);
  whileVisible($("spots"), (now) => {
    if (!changed) changed = now;
    if (chosen || now - changed < 3200) return;
    changed = now;
    place = (place + 1) % places.length;
    buttons[place].select();
  });

  // The Reiki Journey card: the first badge is stamped when the card is reached, or again on request.
  const card = $("journey-card");
  const stamp = () => {
    card.classList.remove("waiting", "stamped");
    void card.offsetWidth; // Restarts the animation.
    card.classList.add("stamped");
    $("stamp").textContent = "Your Reiki Level 1 badge is on";
  };
  card.classList.add("waiting");
  $("stamp").addEventListener("click", stamp);
  const reached = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    reached.disconnect();
    setTimeout(() => card.classList.contains("waiting") && stamp(), calm.matches ? 0 : 1600);
  }, { threshold: 0.6 });
  reached.observe(card);
  card.parentElement.addEventListener("pointermove", (event) => {
    if (calm.matches) return;
    const box = card.parentElement.getBoundingClientRect();
    card.style.setProperty("--ry", `${((event.clientX - box.left) / box.width - 0.5) * 22}deg`);
    card.style.setProperty("--rx", `${(0.5 - (event.clientY - box.top) / box.height) * 16}deg`);
  });
  card.parentElement.addEventListener("pointerleave", () => {
    card.style.removeProperty("--rx");
    card.style.removeProperty("--ry");
  });

  // Healers: swipe, arrow buttons or arrow keys.
  const list = $("healer-list");
  const slide = (direction) => list.scrollBy({
    left: direction * ((list.firstElementChild?.clientWidth || 300) + 20), behavior: calm.matches ? "auto" : "smooth",
  });
  $("prev").addEventListener("click", () => slide(-1));
  $("next").addEventListener("click", () => slide(1));
  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    slide(event.key === "ArrowRight" ? 1 : -1);
  });
})();
