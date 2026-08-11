import type { Metadata } from "next";
import { StrategyBuilder } from "@/components/demo/StrategyBuilder";
import "./strategy-demo.css";

export const metadata: Metadata = {
  title: "Strategy builder · Shield demo",
  description: "Pick interest, fuel, energy, or forex risks and get a single or combo Kalshi hedge.",
};

export default function StrategyDemoPage() {
  return (
    <main className="sb-shell">
      <StrategyBuilder />
    </main>
  );
}
