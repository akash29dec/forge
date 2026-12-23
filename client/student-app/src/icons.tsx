import {
  BookOpen, CalendarCheck, CalendarDays, Camera, Gift, Globe, Home, Image, Mail, MapPin, Megaphone, MessageCircle, Music, Phone, PlaySquare, Star,
  Trophy, User, Video, Wallet, type LucideIcon,
} from "lucide-react";
import type { MenuIcon } from "@/lib/student-app/config";

/** The icons staff can pick for menu lines and quick links. */
export const ICONS: Record<MenuIcon, LucideIcon> = {
  home: Home, megaphone: Megaphone, calendar: CalendarDays, trophy: Trophy, wallet: Wallet, attendance: CalendarCheck, user: User,
  link: Globe, whatsapp: MessageCircle, phone: Phone, instagram: Camera, youtube: PlaySquare, map: MapPin, mail: Mail,
  video: Video, music: Music, book: BookOpen, image: Image, gift: Gift, star: Star,
};
