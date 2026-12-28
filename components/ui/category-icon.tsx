import {
  ArrowLeftRight, Armchair, Baby, Banknote, CarTaxiFront, CircleParking, CreditCard, Droplet, HandCoins, HandHeart, Laptop, Landmark, Shirt, Trash2, Wrench, Car, Coffee, Dumbbell, Film, Fuel, Gift, GraduationCap, HeartPulse, House, PawPrint, PiggyBank,
  Plane, ShieldCheck, ShoppingBag, ShoppingBasket, Smartphone, Tag, TrainFront, Utensils, Wifi, Zap, type LucideIcon,
} from "lucide-react";
import { categoryIconName, type CategoryIconName } from "../../lib/category-icons";

const icons: Record<CategoryIconName, LucideIcon> = {
  tag: Tag, home: House, groceries: ShoppingBasket, dining: Utensils, coffee: Coffee, shopping: ShoppingBag, transport: TrainFront,
  car: Car, fuel: Fuel, utilities: Zap, phone: Smartphone, internet: Wifi, insurance: ShieldCheck, health: HeartPulse,
  fitness: Dumbbell, entertainment: Film, travel: Plane, education: GraduationCap, gifts: Gift, pets: PawPrint, kids: Baby,
  income: Banknote, savings: PiggyBank, transfer: ArrowLeftRight, water: Droplet, waste: Trash2, repair: Wrench, clothing: Shirt,
  furniture: Armchair, electronics: Laptop, taxi: CarTaxiFront, parking: CircleParking, card: CreditCard, cash: HandCoins, bank: Landmark,
  taxes: Landmark, charity: HandHeart,
};

const sizes = { sm: { box: "size-6", icon: 13 }, md: { box: "size-8", icon: 16 } };

/** A category's icon on a tint of its color. Decorative, so show the name beside it. */
export function CategoryIcon({ icon, color, size = "md" }: { icon: string; color?: string; size?: keyof typeof sizes }) {
  const Icon = icons[categoryIconName(icon)];
  const tint = color ?? "var(--color-chart-axis)";
  return <span aria-hidden="true" className={`inline-grid shrink-0 place-items-center rounded-lg ${sizes[size].box}`}
    style={{ background: `color-mix(in srgb, ${tint} 18%, var(--color-surface))`, color: `color-mix(in srgb, ${tint} 45%, var(--color-ink))` }}>
    <Icon size={sizes[size].icon} />
  </span>;
}
