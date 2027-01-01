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
  const drifting = document.querySelectorAll("main h2, .chips, .answer, .lead, .covers li, .body-map, .steps li, .photo, .portrait, .tilt, blockquote, #healer-list, .card, details");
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

  // First screen: golden sparks rise from between the hands. Half of them reach for the pointer.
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
    // The photo is 1024 by 1024, the light is at 512, 635, and the crop matches object-position in landing.css.
    const zoom = Math.max(width, height) * 1.08 / 1024;
    hands.x = width / 2;
    hands.y = height * -0.04 + (height * 1.08 - 1024 * zoom) * 0.06 + 635 * zoom;
    scene.style.setProperty("--hx", `${hands.x}px`);
    scene.style.setProperty("--hy", `${hands.y}px`);
  }).observe(scene);

  const spark = (life = 0) => ({
    x: (Math.random() - 0.5) * 70, y: Math.random() * 40, life,
    speed: 0.0022 + Math.random() * 0.003, size: 3 + Math.random() * 11, sway: Math.random() * 6.28, spread: (Math.random() - 0.5) * 1.6,
  });
  const sparks = Array.from({ length: 72 }, () => spark(Math.random()));
  whileVisible(scene, (now) => {
    paint.clearRect(0, 0, width, height);
    paint.globalCompositeOperation = "lighter";
    pointer.pull *= 0.985;
    sparks.forEach((item, index) => {
      item.life += item.speed;
      if (item.life >= 1) sparks[index] = item = spark();
      const rise = item.life * height * 0.5;
      let x = hands.x + item.x + item.spread * rise * 0.55 + Math.sin(now / 900 + item.sway) * 12;
      let y = hands.y + item.y - rise;
      if (index % 2) {
        x += (pointer.x - x) * pointer.pull * item.life * 0.75;
        y += (pointer.y - y) * pointer.pull * item.life * 0.75;
      }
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

  // The top bar marks the section being read, and its menu closes after a choice.
  const links = [...document.querySelectorAll(".links a")];
  const reading = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      const link = links.find((item) => item.hash === `#${target.id}`);
      if (isIntersecting) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  }, { rootMargin: "-45% 0px -54% 0px" });
  for (const link of links) reading.observe(document.querySelector(link.hash));
  $("menu").addEventListener("click", () => $("menu").hidePopover());

  // The breathing lotus.
  function bloom(open, seconds) {
    const { style } = $("lotus");
    style.setProperty("--t", `${seconds}s`);
    style.setProperty("--s", String(0.55 + open * 0.6));
    style.setProperty("--open", String(0.72 + open * 0.28));
    style.setProperty("--lit", String(0.72 + open * 0.38));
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
    if (label.includes("Kannada")) chip.dataset.india = ""; // Hidden from visitors abroad.
    chip.addEventListener("click", () => {
      chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"));
      const count = $("chips").querySelectorAll('[aria-pressed="true"]').length;
      $("answer").textContent = !count ? "Choose as many as you like."
        : count < 3 ? "Level 1 is a good place to begin." : "Level 1 was made for exactly this.";
    });
    return chip;
  }));

  // Hand postures: the pictures fade from one to the next by themselves until someone chooses.
  // Each is [name, height of the hands in its picture].
  const places = [["Eyes", "15%"], ["Heart", "57%"], ["Solar plexus", "76%"], ["Hara", "88%"]];
  const pictures = $("postures").querySelectorAll("img");
  const buttons = places.map(([label, height], index) => {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    button.select = () => {
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      pictures.forEach((picture, other) => picture.classList.toggle("on", other === index));
      $("postures").style.setProperty("--at", height);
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
