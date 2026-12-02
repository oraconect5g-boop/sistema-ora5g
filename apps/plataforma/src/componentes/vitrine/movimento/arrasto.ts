// Girar o globo com a mão, só no hero (vitrine V6, src/motion/arrasto.js): arrasta e solta com inércia. Ao descer a
// página o giro volta a zero e o roteiro da rolagem segue igual. No toque, só de lado: a rolagem vertical é da página.
import type { Coreografia } from "./coreografia";
import { amortecer, limitar, type Tela } from "./rolagem";

const GRAUS = 180 / Math.PI;

export function criarArrasto(raiz: HTMLElement, coreografia: Coreografia, tela: Tela, sinal: AbortSignal) {
  const hero = raiz.querySelector<HTMLElement>(".hero");
  if (!hero) return { quadro() {} };
  const { giro, atual } = coreografia;
  const vel = { lat: 0, lon: 0 };
  let arrastando = false;
  let toque = false;
  let x0 = 0;
  let y0 = 0;
  let t0 = 0;

  // só enquanto o hero está quase todo na tela
  const ativo = () => tela.y < hero.offsetHeight * 0.3;
  const noGlobo = (x: number, y: number) => Math.hypot(x - atual.cx, y - atual.cy) < atual.r * 0.98;
  const emControle = (alvo: EventTarget | null) => alvo instanceof Element && alvo.closest("a, button") !== null;

  hero.addEventListener("pointerdown", (e) => {
    if (!ativo() || e.button !== 0) return;
    if (emControle(e.target) || !noGlobo(e.clientX, e.clientY)) return;
    if (e.pointerType === "mouse") e.preventDefault(); // não seleciona o texto
    arrastando = true;
    toque = e.pointerType !== "mouse";
    x0 = e.clientX;
    y0 = e.clientY;
    t0 = e.timeStamp;
    vel.lat = vel.lon = 0;
    hero.setPointerCapture(e.pointerId);
    hero.classList.add("is-girando");
  }, { signal: sinal });

  hero.addEventListener("pointermove", (e) => {
    if (!arrastando) {
      if (e.pointerType === "mouse") hero.classList.toggle("is-giravel", ativo() && !emControle(e.target) && noGlobo(e.clientX, e.clientY));
      return;
    }
    const dt = Math.max(1, e.timeStamp - t0) / 1000;
    // a superfície acompanha a mão: um raio arrastado gira um radiano
    const dLon = -((e.clientX - x0) / atual.r) * GRAUS;
    const dLat = toque ? 0 : ((e.clientY - y0) / atual.r) * GRAUS;
    giro.lon += dLon;
    giro.lat = limitar(giro.lat + dLat, -40, 40);
    vel.lon = dLon / dt;
    vel.lat = dLat / dt;
    x0 = e.clientX;
    y0 = e.clientY;
    t0 = e.timeStamp;
  }, { signal: sinal });

  function soltar(e: PointerEvent) {
    if (!arrastando) return;
    arrastando = false;
    hero?.classList.remove("is-girando");
    // soltar parado não joga o globo
    if (e.timeStamp - t0 > 80) vel.lat = vel.lon = 0;
    vel.lon = limitar(vel.lon, -720, 720);
    vel.lat = limitar(vel.lat, -360, 360);
  }
  hero.addEventListener("pointerup", soltar, { signal: sinal });
  hero.addEventListener("pointercancel", soltar, { signal: sinal });
  hero.addEventListener("pointerleave", () => hero.classList.remove("is-giravel"), { signal: sinal });
  sinal.addEventListener("abort", () => hero.classList.remove("is-giravel", "is-girando"));

  function quadro(dt: number) {
    if (arrastando) return;
    giro.lon += vel.lon * dt;
    giro.lat = limitar(giro.lat + vel.lat * dt, -40, 40);
    vel.lon = amortecer(vel.lon, 0, 2.6, dt);
    vel.lat = amortecer(vel.lat, 0, 2.6, dt);
    // o giro de lado fica onde a mão deixou; a inclinação volta devagar ao roteiro
    giro.lat = amortecer(giro.lat, 0, 1.2, dt);
    if (!ativo()) {
      // fora do hero: volta pelo caminho mais curto (a volta inteira não aparece)
      giro.lon = (((giro.lon % 360) + 540) % 360) - 180;
      giro.lon = amortecer(giro.lon, 0, 3, dt);
      vel.lon = vel.lat = 0;
    }
  }

  return { quadro };
}
