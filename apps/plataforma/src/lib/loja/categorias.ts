// O desenho das categorias da loja online (lote ONLINE-g): um ícone para cada família, achado pelo nome (sem acento e sem
// diferença de maiúsculas; a família que não se reconhece fica com o pacote). ONLINE-k: os atalhos da vitrine principal
// saíram com o catálogo da V6, e o ícone ficou no cartão do produto sem foto.
import {
  BatteryCharging, BatteryFull, Cable, Calculator, Camera, CupSoda, Gamepad2, Headphones, KeyRound, Lamp, Laptop, Layers, Lock,
  MemoryStick, Mic, Package, Plug, ShieldCheck, Smartphone, Sparkles, Speaker, Usb, Watch, type LucideIcon,
} from "lucide-react";

const normal = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

const ICONES: readonly (readonly [RegExp, LucideIcon])[] = [
  [/CAIXA DE SOM/, Speaker], [/CAPA|CAPINHA/, Smartphone], [/PELICULA/, ShieldCheck], [/CARREGADOR|FONTE/, BatteryCharging],
  [/CABO/, Cable], [/FONE|HEADSET/, Headphones], [/PILHA|BATERIA/, BatteryFull], [/GAMER|CONTROLE/, Gamepad2], [/PENDRIVE/, Usb],
  [/MEMORIA/, MemoryStick], [/MICROFONE/, Mic], [/CAMERA/, Camera], [/SMARTWATCH|RELOGIO/, Watch], [/LUMINARIA|LAMPADA/, Lamp],
  [/GARRAFA/, CupSoda], [/CADEADO/, Lock], [/CALCULADORA/, Calculator], [/CHAVE/, KeyRound], [/MAQUIAGEM/, Sparkles],
  [/ADAPTADOR|TOMADA/, Plug], [/SUPORTE/, Layers], [/INFORMATICA/, Laptop], [/CELULAR|APARELHO/, Smartphone],
];

/** O ícone da categoria pelo nome; a que não se reconhece fica com o pacote. */
export function iconeDaCategoria(nome: string): LucideIcon {
  const n = normal(nome);
  return ICONES.find(([regra]) => regra.test(n))?.[1] ?? Package;
}
