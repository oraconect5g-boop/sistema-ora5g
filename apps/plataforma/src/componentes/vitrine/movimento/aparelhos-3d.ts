// A ilustração 3D dos aparelhos em destaque (vitrine V6, src/motion/aparelhos-3d.js): modelos originais simplificados,
// desenhados pelas referências públicas dos fabricantes. A foto é o padrão; o botão "Ver ilustração 3D" (que vem do
// servidor escondido e aparece aqui) troca a foto pelo modelo, que gira com a mão. Um canvas só, levado à figura escolhida.
import {
  AmbientLight, BoxGeometry, CylinderGeometry, DirectionalLight, Group, Mesh, MeshStandardMaterial, OrthographicCamera,
  Scene, WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { amortecer, type Quadro } from "./rolagem";

const CORES = {
  iphone: { body: 0x622c3d, edge: 0xa66d82, camera: 0x522331, screen: 0x2a1029 },
  poco: { body: 0x89514b, edge: 0xb98476, camera: 0x514744, screen: 0x201a39 },
} as const;
type Modelo = keyof typeof CORES;
const ehModelo = (m: string | undefined): m is Modelo => m === "iphone" || m === "poco";

function material(color: number, metalness = 0.36, roughness = 0.35) {
  return new MeshStandardMaterial({ color, metalness, roughness });
}
function caixa(g: Group, w: number, h: number, d: number, r: number, m: MeshStandardMaterial, x = 0, y = 0, z = 0) {
  const malha = new Mesh(new RoundedBoxGeometry(w, h, d, 3, r), m);
  malha.position.set(x, y, z);
  g.add(malha);
}
function disco(g: Group, r: number, d: number, m: MeshStandardMaterial, x: number, y: number, z: number) {
  const malha = new Mesh(new CylinderGeometry(r, r, d, 24), m);
  malha.rotation.x = Math.PI / 2;
  malha.position.set(x, y, z);
  g.add(malha);
}

function criarAparelho(tipo: Modelo): Group {
  const c = CORES[tipo];
  const g = new Group();
  const metal = material(c.edge, 0.65);
  const corpo = material(c.body);
  const camera = material(c.camera);
  const preto = material(0x0b0c16, 0.25, 0.24);
  const vidro = material(0x1b2a5b, 0.44, 0.18);
  caixa(g, 2.02, 4.06, 0.24, 0.17, metal);
  caixa(g, 1.94, 3.98, 0.075, 0.17, corpo, 0, 0, 0.14);
  caixa(g, 1.88, 3.92, 0.057, 0.17, preto, 0, 0, -0.137);
  caixa(g, 1.77, 3.79, 0.034, 0.16, material(c.screen, 0.2, 0.35), 0, 0, -0.172);
  caixa(g, 0.46, 0.1, 0.015, 0.037, preto, 0, 1.68, -0.197);
  for (const [y, lado, comprimento] of [[0.72, -1, 0.42], [0.18, -1, 0.34], [0.5, 1, 0.48]] as const) {
    caixa(g, 0.058, comprimento, 0.095, 0.025, metal, 1.02 * lado, y, 0);
  }
  const iphone = tipo === "iphone";
  caixa(g, iphone ? 1.91 : 1.88, iphone ? 1.2 : 1.48, 0.17, 0.13, camera, 0, 1.29, 0.231);
  const lentes = iphone ? [[-0.56, 1.6], [-0.55, 1.01], [0.03, 1.31]] as const : [[0.08, 1.59], [0.57, 1.59], [0.08, 1.0], [0.57, 1.0]] as const;
  for (const [x, y] of lentes) {
    disco(g, 0.248, 0.05, metal, x, y, 0.344);
    disco(g, 0.197, 0.035, preto, x, y, 0.382);
    disco(g, 0.136, 0.026, vidro, x, y, 0.413);
    disco(g, 0.061, 0.016, material(0x263576, 0.38, 0.19), x + 0.018, y + 0.02, 0.432);
  }
  if (iphone) {
    disco(g, 0.109, 0.036, material(0xf0e3ce, 0.05, 0.22), 0.61, 1.6, 0.354);
    disco(g, 0.079, 0.03, preto, 0.61, 1.025, 0.352);
  } else {
    disco(g, 0.323, 0.038, metal, -0.5, 1.27, 0.348);
    disco(g, 0.283, 0.027, material(0x2e3036, 0.5, 0.6), -0.5, 1.27, 0.373);
    const furos = new Group();
    for (let i = -2; i <= 2; i++) {
      for (let j = -3; j <= 3; j++) {
        const m = new Mesh(new BoxGeometry(0.023, 0.023, 0.012), preto);
        m.position.set(-0.5 + i * 0.074, 1.27 + j * 0.052, 0.396);
        furos.add(m);
      }
    }
    g.add(furos);
  }
  return g;
}

function descartarGrupo(g: Group) {
  g.traverse((o) => {
    if (o instanceof Mesh) {
      o.geometry.dispose();
      (o.material as MeshStandardMaterial).dispose();
    }
  });
}

export function iniciarAparelhos3D(raiz: HTMLElement, aCadaQuadro: (f: Quadro) => () => void, sinal: AbortSignal) {
  const artes = [...raiz.querySelectorAll<HTMLElement>("[data-modelo-3d]")];
  if (!artes.length || sinal.aborted) return;
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  const canvas = renderer.domElement;
  canvas.className = "ora-aparelho-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const cena = new Scene();
  const camera = new OrthographicCamera(-3, 3, 2.8, -2.8, 0.1, 80);
  camera.position.z = 9;
  cena.add(new AmbientLight(0xcbc7e7, 2.05));
  for (const [cor, intensidade, x, y, z] of [[0xffded0, 3, 3, 5, 7], [0x81a5ff, 4, -4, 1, 2], [0xc9b5ff, 2, -1, -4, -6]] as const) {
    const luz = new DirectionalLight(cor, intensidade);
    luz.position.set(x, y, z);
    cena.add(luz);
  }
  const modelos = new Map<Modelo, Group>();
  const escolhidas = new Set<HTMLElement>();
  const botoes: HTMLButtonElement[] = [];
  for (const arte of artes) {
    const botao = arte.querySelector<HTMLButtonElement>("[data-alternar-3d]");
    if (!botao) continue;
    botoes.push(botao);
    botao.hidden = false;
    botao.addEventListener("click", () => {
      const ligada = !escolhidas.has(arte);
      if (ligada) escolhidas.add(arte);
      else escolhidas.delete(arte);
      botao.setAttribute("aria-pressed", String(ligada));
    }, { signal: sinal });
  }
  let ativa: HTMLElement | null = null;
  let obj: Group | null = null;
  let giro = 0;
  let yAlvo = 0;
  let arraste: { id: number; x: number; giro: number } | null = null;
  let w = 0;
  let h = 0;
  let perdeu = false;
  const liberar = () => {
    ativa?.classList.remove("ora-3d-ativo");
    canvas.remove();
    ativa = null;
    if (obj) cena.remove(obj);
    obj = null;
    w = 0;
    h = 0;
    arraste = null;
  };
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); perdeu = true; liberar(); }, { signal: sinal });
  canvas.addEventListener("webglcontextrestored", () => { perdeu = false; }, { signal: sinal });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    arraste = { id: e.pointerId, x: e.clientX, giro: yAlvo };
    canvas.setPointerCapture(e.pointerId);
  }, { signal: sinal });
  canvas.addEventListener("pointermove", (e) => {
    if (arraste?.id === e.pointerId) yAlvo = arraste.giro + (e.clientX - arraste.x) * 0.014;
  }, { signal: sinal });
  for (const nome of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    canvas.addEventListener(nome, (e) => { if (arraste?.id === e.pointerId) arraste = null; }, { signal: sinal });
  }
  const candidatas = new Set<Element>();
  const observador = new IntersectionObserver((itens) => {
    for (const it of itens) {
      if (it.isIntersecting) candidatas.add(it.target);
      else candidatas.delete(it.target);
    }
  }, { threshold: 0.12 });
  artes.forEach((a) => observador.observe(a));
  const tirar = aCadaQuadro((dt, tempo) => {
    if (perdeu) return;
    const nova = ativa && candidatas.has(ativa) && escolhidas.has(ativa) ? ativa : artes.find((a) => candidatas.has(a) && escolhidas.has(a));
    if (!nova) {
      if (ativa) liberar();
      return;
    }
    if (nova !== ativa) {
      liberar();
      ativa = nova;
      // data-modelo-3d: o hífen antes do dígito fica no nome do dataset ("modelo-3d"); a V6 lia dataset.modelo3d, que não
      // existe, e a ilustração nunca abria
      const id = nova.getAttribute("data-modelo-3d") ?? undefined;
      if (!ehModelo(id)) return;
      const modelo = modelos.get(id) ?? criarAparelho(id);
      modelos.set(id, modelo);
      obj = modelo;
      cena.add(modelo);
      nova.append(canvas);
      giro = yAlvo = -0.46;
    }
    const largura = nova.clientWidth;
    const altura = nova.querySelector("img")?.clientHeight ?? 0;
    if (!largura || !altura || !obj) return;
    if (w !== largura || h !== altura) {
      w = largura;
      h = altura;
      const a = w / h;
      camera.left = -2.8 * a;
      camera.right = 2.8 * a;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    giro = amortecer(giro, yAlvo, 9, dt);
    obj.rotation.set(0.09, giro + (arraste ? 0 : Math.sin(tempo * 1.18) * 0.15), -0.13);
    renderer.render(cena, camera);
    if (!nova.classList.contains("ora-3d-ativo")) nova.classList.add("ora-3d-ativo");
  });
  sinal.addEventListener("abort", () => {
    tirar();
    observador.disconnect();
    liberar();
    botoes.forEach((b) => { b.hidden = true; b.setAttribute("aria-pressed", "false"); });
    modelos.forEach(descartarGrupo);
    renderer.dispose();
  });
}
