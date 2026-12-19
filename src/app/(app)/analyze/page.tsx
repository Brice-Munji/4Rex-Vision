import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ScanSearch } from "lucide-react";
import { getCurrentUser } from "@/lib/current-user";
import { getUsageSummary } from "@/lib/usage";
import { isProActive } from "@/lib/journal/access";
import { PageHeader } from "@/components/dashboard/page-header";
import { RexAnalyzer } from "@/components/rex/rex-analyzer";
import { SyntheticAnalyzer } from "@/components/synthetic/synthetic-analyzer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const metadata: Metadata = {
  title: "Analyze Chart · 4RexVision",
};

export default async function AnalyzePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const usage = await getUsageSummary(user);
  const isPro = isProActive(user);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <PageHeader
        icon={<ScanSearch className="h-5 w-5" />}
        title="Analyze Chart"
        description="Upload a chart and let Rex prepare a professional market report."
      />

      {/* Mode selector — Forex keeps its existing APA engine and behavior
          unchanged (default tab); Synthetic Indices runs the independent
          Synthetic APA engine (src/lib/synthetic/) via its own server
          action (src/actions/analyze-synthetic.ts). The two never share
          usage tracking, provider calls, or analysis logic. */}
      <Tabs defaultValue="forex">
        <TabsList>
          <TabsTrigger value="forex">Forex</TabsTrigger>
          <TabsTrigger value="synthetic">Synthetic Indices</TabsTrigger>
        </TabsList>

        <TabsContent value="forex">
          <RexAnalyzer
            usage={{
              plan: user.plan,
              used: usage.used,
              limit: usage.unlimited ? 0 : usage.limit,
              unlimited: usage.unlimited,
            }}
          />
        </TabsContent>

        <TabsContent value="synthetic">
          <SyntheticAnalyzer isPro={isPro} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
