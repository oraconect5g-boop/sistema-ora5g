import { Activity, ArrowRightLeft, BarChart3, Building2, CalendarClock, ChartColumn, ChartLine, ClipboardCheck, ContactRound, CreditCard, FileText, FileUp, Filter, Globe, HandCoins, House, Landmark, MessageCircle, MessagesSquare, Package, PackagePlus, PiggyBank, PlugZap, Receipt, ReceiptText, Rocket, Scale, ScrollText, ShoppingCart, Signal, Sparkles, Tags, Target, Users, Wallet, Wrench, type LucideIcon } from "lucide-react";

const ICONES: Record<string, LucideIcon> = {
  inicio: House,
  vender: ShoppingCart,
  vendas: Receipt,
  estoque: Package,
  aprovacoes: ClipboardCheck,
  connect: Signal,
  assistencia: Wrench,
  metas: Target,
  financeiro: Wallet,
  relatorios: ChartColumn,
  gestao: BarChart3,
  tendencias: ChartLine,
  clientes: MessageCircle,
  contatos: ContactRound,
  funil: Filter,
  agenda: CalendarClock,
  conversas: MessagesSquare,
  ia: Sparkles,
  conciliacao: Scale,
  maquininhas: CreditCard,
  financeiras: HandCoins,
  recebiveis: CalendarClock,
  contas: ReceiptText,
  resultado: PiggyBank,
  previsao: Landmark,
  produtos: Tags,
  canais: Globe,
  lojas: Building2,
  equipe: Users,
  cadastro: PackagePlus,
  importacao: FileUp,
  auditoria: ScrollText,
  notas: FileText,
  transferencias: ArrowRightLeft,
  operacao: Activity,
  entregas: Rocket,
  integracoes: PlugZap,
};

export function Icone({ nome, className = "size-5" }: { nome: string; className?: string }) {
  const Componente = ICONES[nome] ?? House;
  return <Componente aria-hidden className={className} />;
}
