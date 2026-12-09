// O globo ao vivo (vitrine V6, src/motion/globo.js, com Three.js): luz de cima à esquerda com terminador suave e os
// pontos das regiões na cor do acento, com brilho. A superfície é desenhada aqui, sem imagem: grafite quente com a grade
// de latitude e longitude a cada 15° (ORA-V6-0054). Saíram a textura de cor (dita Blue Marble da NASA, sem a fonte exata)
// e o relevo por normal map (sem origem): nenhum dos dois tinha a origem comprovada.
// Câmera ortográfica em pixels de CSS: o globo é posicionado e medido como um elemento da página.
import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, Matrix3, Mesh, OrthographicCamera, Points, Scene,
  ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer,
} from "three";

const RAD = Math.PI / 180;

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
  varying vec3 vObj;
  varying vec3 vNw;
  void main() {
    vObj = position;
    vNw = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragTerra = (n: number) => /* glsl */ `
  uniform vec3 uLuz;
  uniform vec3 uPontos[${n}];
  uniform float uBrilho[${n}];
  uniform vec3 uLaranja;
  uniform vec3 uFundo;
  uniform vec3 uGrade;
  uniform float uPx;
  uniform float uExposicao;
  varying vec3 vObj;
  varying vec3 vNw;

  // uma linha da grade a cada 15°, com uns 1 px de CSS (uPx = pixels da tela por pixel de CSS; fw = quanto c anda por
  // pixel da tela)
  float linha(float c, float fw) {
    float d = abs(fract(c + 0.5) - 0.5) / max(fw, 1e-5);
    return 1.0 - smoothstep(0.25 * uPx, 1.0 * uPx, d);
  }

  void main() {
    vec3 n0 = normalize(vObj);
    // latitude e longitude na convenção de pontoNaEsfera (z = -cos(lat) sen(lon)); a segunda longitude tem o corte do
    // atan do outro lado do globo, para a largura da linha não saltar no corte
    float lat = degrees(asin(clamp(n0.y, -1.0, 1.0))) / 15.0;
    float lon = degrees(atan(-n0.z, n0.x)) / 15.0;
    float lon2 = degrees(atan(n0.z, -n0.x)) / 15.0;
    float paralelos = linha(lat, fwidth(lat));
    float meridianos = linha(lon, min(fwidth(lon), fwidth(lon2))) * smoothstep(0.9985, 0.99, abs(n0.y));
    vec3 base = mix(uFundo, uGrade, max(paralelos, meridianos));

    vec3 Ng = normalize(vNw);
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L = uLuz;
    float ndl = dot(Ng, L);
    float luz = smoothstep(-0.32, 0.9, ndl);             // terminador suave
    vec3 cor = base * (0.075 + luz * 1.22);

    // um brilho fosco largo, só do lado da luz
    vec3 H = normalize(L + V);
    cor += vec3(0.62, 0.58, 0.54) * pow(max(dot(Ng, H), 0.0), 26.0) * luz * 0.05;

    // borda: luz rasante do lado da luz, sombra fina no resto
    float vista = max(dot(Ng, V), 0.0);
    float fres = pow(1.0 - vista, 5.0);
    cor += vec3(0.80, 0.74, 0.68) * fres * smoothstep(0.0, 0.8, ndl) * 0.22;
    cor *= mix(1.0, 0.55, pow(1.0 - vista, 6.0) * (1.0 - luz));

    // poça de luz em volta de cada ponto aceso
    float poca = 0.0;
    for (int i = 0; i < ${n}; i++) {
      float d = 1.0 - dot(n0, uPontos[i]);
      poca += uBrilho[i] * (exp(-d * 5200.0) * 0.9 + exp(-d * 700.0) * 0.28);
    }
    cor += uLaranja * poca * (0.55 + 0.45 * luz);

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
  { leve, regioes, acento, aoFicarPronto }: { leve: boolean; regioes: readonly { lat: number; lon: number }[]; acento: string; aoFicarPronto: () => void },
): Globo {
  const N = regioes.length;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);

  const cena = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, -4000, 4000);
  camera.position.set(0, 0, 2000);

  let descartado = false;

  // a cor do acento vem do CSS (--acento da vitrine): trocar a paleta troca a luz dos pontos
  const laranja = new Color(acento || "#7597ff");
  const pontos = regioes.map((r) => pontoNaEsfera(r.lat, r.lon));
  const brilho = new Float32Array(N);
  const rot = new Matrix3();

  const uniforms = {
    uLuz: { value: new Vector3(-0.78, 0.52, 0.42).normalize() },
    uPontos: { value: pontos },
    uBrilho: { value: brilho },
    uLaranja: { value: laranja },
    uRot: { value: rot },
    // em linear (o colorspace_fragment passa para sRGB): o fundo grafite quente e a grade em cinza quente
    uFundo: { value: new Vector3(0.0075, 0.007, 0.0065) },
    uGrade: { value: new Vector3(0.075, 0.069, 0.062) },
    uPx: { value: dpr },
    uExposicao: { value: 1.0 },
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
  // sem imagem para esperar: fica pronto quando os shaders compilam (o globo parado sai só então)
  // Sem a extensão KHR_parallel_shader_compile, o compileAsync do Three avisa no console: aí compila direto (aceite de 08/12).
  const compilado: Promise<unknown> = renderer.extensions.has("KHR_parallel_shader_compile") ? renderer.compileAsync(cena, camera) : Promise.resolve(renderer.compile(cena, camera));
  compilado.then(() => { if (!descartado) aoFicarPronto(); }, () => {});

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
      renderer.dispose();
    },
  };
}
