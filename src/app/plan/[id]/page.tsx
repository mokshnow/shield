import { notFound } from "next/navigation";
import { PlanDocument } from "@/components/PlanDocument";
import { PlanPageActions } from "@/components/PlanPageActions";
import { loadPlan } from "@/lib/hedge/planStore";

type Props = {
  params: Promise<{ id: string }>;
};

export default async function PlanPage({ params }: Props) {
  const { id } = await params;
  const plan = await loadPlan(id);
  if (!plan) notFound();

  return (
    <main className="shell plan-shell">
      <PlanPageActions planId={id} />
      <PlanDocument plan={plan} planId={id} />
      <p className="footer-note">
        <a href="/" style={{ color: "inherit" }}>
          ← Back to Shield
        </a>
      </p>
    </main>
  );
}
