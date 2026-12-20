import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/guards";

export default async function HomePage() {
  const me = await requireSession();
  redirect(me.role === "admin" ? "/admin/users" : "/me/flatcrates");
}
