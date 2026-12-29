// O globo ao vivo (vitrine V6, src/motion/globo.js, com Three.js): a textura de cor no cinza quente, o relevo por
// normal map, luz de cima à esquerda com terminador suave e os pontos das regiões na cor do acento, com brilho.
// As texturas (J09) são as do Norte original, iguais byte a byte às de 9f87cf41: a cor vem do Blue Marble Next
// Generation, julho de 2004 (Reto Stöckli, NASA Earth Observatory), com a máscara de água do GEBCO 2008 (Jesse Allen,
// GEBCO/BODC); o relevo vem do GEBCO 2008.
// Créditos e licenças em docs/aceite/ONLINE-j.md.
// Câmera ortográfica em pixels de CSS: o globo é posicionado e medido como um elemento da página.
import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, LinearFilter, LinearMipmapLinearFilter, Matrix3,
  Mesh, OrthographicCamera, Points, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, TextureLoader, Vector3,
  WebGLRenderer,
} from "three";

const RAD = Math.PI / 180;
export const TEXTURAS = "/vitrine/texturas";

/** O único par que o globo baixa: 2048 px no aparelho leve, 4096 px no resto; nunca os dois. */
export function texturasDoGlobo(leve: boolean): { cor: string; relevo: string } {
  const tam = leve ? 2048 : 4096;
  return { cor: `${TEXTURAS}/terra-cor-${tam}.webp`, relevo: `${TEXTURAS}/terra-relevo-${tam}.webp` };
}

export interface EstadoDoGlobo {
  cx: number;
  cy: number;
  r: number;
  lat: number;
  lon: number;
}

export interface Projecao {
  x: number;
  y: number;
  face: number;
}

export interface Globo {
  brilho: Float32Array;
  medir(w: number, h: number): void;
  aplicar(e: EstadoDoGlobo): void;
  /** posição na tela (px de CSS) e quanto o ponto i está de frente (z de -1 a 1) */
  projetar(i: number, alvo: Projecao): Projecao;
  desenhar(): void;
  descartar(): void;
}

// mesma convenção do SphereGeometry do Three (u = (lon + 180) / 360)
function pontoNaEsfera(lat: number, lon: number): Vector3 {
  const f = lat * RAD;
  const l = lon * RAD;
  return new Vector3(Math.cos(f) * Math.cos(l), Math.sin(f), -Math.cos(f) * Math.sin(l));
}

const vertTerra = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vObj;
  varying vec3 vNw;
  void main() {
    vUv = uv;
    vObj = position;
    vNw = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragTerra = (n: number) => /* glsl */ `
  uniform sampler2D uCor;
  uniform sampler2D uRelevo;
  uniform vec3 uLuz;
  uniform vec3 uPontos[${n}];
  uniform float uBrilho[${n}];
  uniform vec3 uLaranja;
  uniform mat3 uRot;
  uniform float uRelevoForca;
  uniform float uExposicao;
  uniform float uContraste;
  varying vec2 vUv;
  varying vec3 vObj;
  varying vec3 vNw;

  void main() {
    vec3 n0 = normalize(vObj);
    vec3 base = texture2D(uCor, vUv).rgb;
    vec4 rel = texture2D(uRelevo, vUv);
    vec2 t = (rel.rg * 2.0 - 1.0) * uRelevoForca;
    float agua = smoothstep(0.35, 0.65, rel.b);
    // contraste só nos continentes, em torno do cinza médio; o oceano fica grafite
    base = mix(max(vec3(0.0), (base - 0.16) * uContraste + 0.16), base, agua);

    // base tangente: leste e norte da própria esfera
    vec3 leste = normalize(vec3(n0.z, 0.0, -n0.x) + vec3(1e-5, 0.0, 1e-5));
    vec3 norte = cross(n0, leste);
    vec3 nObj = normalize(leste * t.x + norte * t.y + n0 * sqrt(max(0.05, 1.0 - dot(t, t))));
    vec3 N = normalize(uRot * nObj);
    vec3 Ng = normalize(vNw);
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L = uLuz;

    float ndlG = dot(Ng, L);
    float luz = smoothstep(-0.32, 0.9, ndlG);           // terminador suave
    float relevo = dot(N, L) - ndlG;                     // o relevo vira para a luz ou contra ela
    float dif = max(0.0, luz * (1.0 + relevo * 2.4));

    vec3 cor = base * (0.075 + dif * 1.22);

    // água: um brilho fosco largo, só do lado da luz
    vec3 H = normalize(L + V);
    float esp = pow(max(dot(N, H), 0.0), 26.0) * agua * luz;
    cor += vec3(0.62, 0.58, 0.54) * esp * 0.05;

    // borda: luz rasante do lado da luz, sombra fina no resto
    float vista = max(dot(Ng, V), 0.0);
    float fres = pow(1.0 - vista, 5.0);
    cor += vec3(0.80, 0.74, 0.68) * fres * smoothstep(0.0, 0.8, ndlG) * 0.22;
    cor *= mix(1.0, 0.55, pow(1.0 - vista, 6.0) * (1.0 - luz));

    // poça de luz em volta de cada ponto aceso
    float poca = 0.0;
    for (int i = 0; i < ${n}; i++) {
      float d = 1.0 - dot(n0, uPontos[i]);
      poca += uBrilho[i] * (exp(-d * 5200.0) * 0.9 + exp(-d * 700.0) * 0.28);
    }
    cor += uLaranja * poca * mix(0.55, 1.0, 1.0 - agua) * (0.55 + 0.45 * luz);

    gl_FragColor = vec4(cor * uExposicao, 1.0);
    #include <colorspace_fragment>
  }
`;

const vertPontos = (n: number) => /* glsl */ `
  attribute float aIdx;
  uniform float uBrilho[${n}];
  uniform float uTam;
  uniform mat3 uRot;
  varying float vFace;
  varying float vBrilho;
  void main() {
    vec3 nW = normalize(uRot * normalize(position));
    vFace = nW.z;
    int i = int(aIdx + 0.5);
    float b = 0.0;
    for (int k = 0; k < ${n}; k++) { if (k == i) b = uBrilho[k]; }
    vBrilho = b;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uTam * (0.72 + 0.38 * clamp(b, 0.0, 1.6));
  }
`;

const fragPontos = /* glsl */ `
  uniform vec3 uLaranja;
  varying float vFace;
  varying float vBrilho;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float nucleo = smoothstep(0.17, 0.07, r);
    float halo = exp(-r * r * 7.5) * 0.55 + exp(-r * r * 26.0) * 0.5;
    float vis = smoothstep(0.04, 0.28, vFace) * clamp(vBrilho, 0.0, 1.6);
    float a = (nucleo + halo) * vis;
    vec3 c = mix(uLaranja, vec3(1.0, 0.94, 0.84), nucleo * 0.75);
    gl_FragColor = vec4(c * a, a);
    #include <colorspace_fragment>
  }
`;

export function criarGlobo(
  canvas: HTMLCanvasElement,
  { leve, regioes, acento, aoFicarPronto, aoFalhar }: {
    leve: boolean; regioes: readonly { lat: number; lon: number }[]; acento: string; aoFicarPronto: () => void; aoFalhar: () => void;
  },
): Globo {
  const N = regioes.length;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);

  const cena = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, -4000, 4000);
  camera.position.set(0, 0, 2000);

  const { cor: urlCor, relevo: urlRelevo } = texturasDoGlobo(leve);
  const carregador = new TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  let faltam = 3; // as duas texturas e a compilação dos shaders
  let falhou = false;
  let descartado = false;
  // pronto só com as duas texturas e os shaders compilados; se um dos três falhar, o globo não fica pronto e quem
  // chamou volta ao parado
  const carregou = () => {
    faltam -= 1;
    if (faltam === 0 && !falhou && !descartado) aoFicarPronto();
  };
  const naoCarregou = () => {
    if (falhou || descartado) return;
    falhou = true;
    aoFalhar();
  };
  const texCor = carregador.load(urlCor, carregou, undefined, naoCarregou);
  texCor.colorSpace = SRGBColorSpace;
  texCor.anisotropy = aniso;
  texCor.minFilter = LinearMipmapLinearFilter;
  texCor.magFilter = LinearFilter;
  const texRelevo = carregador.load(urlRelevo, carregou, undefined, naoCarregou);
  texRelevo.anisotropy = aniso;

  // a cor do acento vem do CSS (--acento da vitrine): trocar a paleta troca a luz dos pontos
  const laranja = new Color(acento || "#7597ff");
  const pontos = regioes.map((r) => pontoNaEsfera(r.lat, r.lon));
  const brilho = new Float32Array(N);
  const rot = new Matrix3();

  const uniforms = {
    uCor: { value: texCor },
    uRelevo: { value: texRelevo },
    uLuz: { value: new Vector3(-0.78, 0.52, 0.42).normalize() },
    uPontos: { value: pontos },
    uBrilho: { value: brilho },
    uLaranja: { value: laranja },
    uRot: { value: rot },
    uRelevoForca: { value: 1.0 },
    uExposicao: { value: 1.0 },
    uContraste: { value: 1.18 },
  };

  const geo = new SphereGeometry(1, leve ? 128 : 192, leve ? 96 : 144);
  const materialDaTerra = new ShaderMaterial({ uniforms, vertexShader: vertTerra, fragmentShader: fragTerra(N) });
  const terra = new Mesh(geo, materialDaTerra);

  const geoP = new BufferGeometry();
  const pos: number[] = [];
  const idx: number[] = [];
  pontos.forEach((p, i) => {
    pos.push(p.x * 1.002, p.y * 1.002, p.z * 1.002);
    idx.push(i);
  });
  geoP.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geoP.setAttribute("aIdx", new Float32BufferAttribute(idx, 1));
  const uPontos = { uBrilho: uniforms.uBrilho, uLaranja: uniforms.uLaranja, uRot: uniforms.uRot, uTam: { value: 30 * dpr } };
  const materialDosPontos = new ShaderMaterial({
    uniforms: uPontos, vertexShader: vertPontos(N), fragmentShader: fragPontos,
    transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending,
  });
  const luzes = new Points(geoP, materialDosPontos);
  luzes.renderOrder = 2;

  const grupo = new Group();
  grupo.add(terra, luzes);
  cena.add(grupo);
  // Sem a extensão KHR_parallel_shader_compile, o compileAsync do Three avisa no console: aí compila direto (aceite de 08/12).
  // Sempre depois de criarGlobo voltar (numa microtarefa): o pronto e a falha nunca chegam no meio da criação, e um erro
  // síncrono do compile vira falha como a rejeição do compileAsync.
  Promise.resolve()
    .then((): unknown => {
      if (descartado) return undefined;
      return renderer.extensions.has("KHR_parallel_shader_compile") ? renderer.compileAsync(cena, camera) : renderer.compile(cena, camera);
    })
    .then(carregou, naoCarregou);

  let W = 1;
  let H = 1;
  const estado: EstadoDoGlobo = { cx: 0, cy: 0, r: 100, lat: 0, lon: 0 };
  const tmp = new Vector3();

  return {
    brilho,
    medir(w, h) {
      W = w;
      H = h;
      renderer.setSize(w, h, false);
      camera.left = -w / 2;
      camera.right = w / 2;
      camera.top = h / 2;
      camera.bottom = -h / 2;
      camera.updateProjectionMatrix();
    },
    aplicar(e) {
      Object.assign(estado, e);
      grupo.position.set(e.cx - W / 2, H / 2 - e.cy, 0);
      grupo.scale.setScalar(e.r);
      grupo.rotation.set(e.lat * RAD, -Math.PI / 2 - e.lon * RAD, 0);
      grupo.updateMatrixWorld(true);
      rot.setFromMatrix4(grupo.matrixWorld);
      // tira a escala da rotação
      const s = 1 / e.r;
      for (let k = 0; k < 9; k++) rot.elements[k] = (rot.elements[k] ?? 0) * s;
      uPontos.uTam.value = Math.max(15, Math.min(30, e.r * 0.074)) * dpr;
    },
    projetar(i, alvo) {
      const p = pontos[i];
      if (!p) return alvo;
      tmp.copy(p).applyMatrix3(rot);
      alvo.x = estado.cx + tmp.x * estado.r * 1.002;
      alvo.y = estado.cy - tmp.y * estado.r * 1.002;
      alvo.face = tmp.z;
      return alvo;
    },
    desenhar() {
      renderer.render(cena, camera);
    },
    descartar() {
      descartado = true;
      geo.dispose();
      geoP.dispose();
      materialDaTerra.dispose();
      materialDosPontos.dispose();
      texCor.dispose();
      texRelevo.dispose();
      renderer.dispose();
    },
  };
}
