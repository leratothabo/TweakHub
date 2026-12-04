import type { Metadata } from "next";
import PricingClient from "./PricingClient";

export const metadata: Metadata = {
  title: "Pricing — pay-as-you-go credits",
  description: "Buy TweakHub credits once and use them on any tool, or subscribe monthly. Pay by card, mobile money or EFT.",
};

export default function PricingPage() {
  return <PricingClient />;
}
