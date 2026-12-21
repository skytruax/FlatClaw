import Link from "next/link";
import { PageHeader } from "@/components/shell/PageHeader";
import CrateAdmin from "@/components/flatcrates/CrateAdmin";
import { requireAdmin } from "@/lib/auth/guards";
import { crateSettings } from "@/lib/flatcode/crate-settings";
import { admin } from "@/lib/flatcode/admin";

export const dynamic = "force-dynamic";

export default async function FlatCrates() {
  await requireAdmin();
  const actor = await admin(new Request("https://localhost/"));
  if (actor instanceof Response) return <p>Administrator access required.</p>;
  return (
    <>
      <PageHeader eyebrow="Admin" title="FlatCrates" description="Create team workspaces and set file and service permissions for each member."
        actions={<Link className="fc-btn fc-btn-on-dark" href="/me/flatcrates">My FlatCrates</Link>} />
      <CrateAdmin initial={crateSettings()} />
    </>
  );
}
