"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, MinusCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type {
  SyntheticAnalysisStatus,
  SyntheticAnalyticalRole,
  SyntheticApaReport,
} from "@/lib/synthetic/analysis/types";

function RoleBadge({ role }: { role: SyntheticAnalyticalRole }) {
  if (role === "primary") return <Badge variant="default">Primary</Badge>;
  if (role === "secondary") return <Badge variant="outline">Secondary</Badge>;
  return <Badge variant="outline">Not applicable to this instrument</Badge>;
}

function StatusIcon({ status }: { status: SyntheticAnalysisStatus }) {
  if (status === "ok") return <CheckCircle2 className="h-4 w-4 text-emerald-400" />;
  if (status === "insufficient_evidence")
    return <CircleDashed className="h-4 w-4 text-amber-400" />;
  return <MinusCircle className="h-4 w-4 text-muted-foreground" />;
}

interface SectionProps {
  label: string;
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  confidence: number;
  summary: string;
  notes: string[];
  evidenceCount: number;
  extra?: React.ReactNode;
}

function SectionCard({
  label,
  status,
  role,
  confidence,
  summary,
  notes,
  evidenceCount,
  extra,
}: SectionProps) {
  return (
    <Card className={cn(role === "not_applicable" && "opacity-70")}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <div className="flex items-center gap-2">
          <StatusIcon status={status} />
          <CardTitle className="text-base">{label}</CardTitle>
        </div>
        <RoleBadge role={role} />
      </CardHeader>
      <CardContent className="space-y-3">
        {extra}
        <p className="text-sm text-muted-foreground">{summary}</p>
        {status !== "not_applicable" && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Analytical confidence</span>
              <span>{confidence}%</span>
            </div>
            <Progress value={confidence} />
          </div>
        )}
        {notes.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {notes.map((n, i) => (
              <li key={i} className="flex gap-1.5">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                <span>{n}</span>
              </li>
            ))}
          </ul>
        )}
        {evidenceCount > 0 && (
          <p className="text-xs text-muted-foreground/70">
            Based on {evidenceCount} piece{evidenceCount === 1 ? "" : "s"} of evidence from the
            chart.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function SyntheticReport({ report }: { report: SyntheticApaReport }) {
  const { instrument } = report;

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold tracking-tight">{instrument.displayName}</h2>
                <Badge variant="outline">{instrument.category.replace("_", " ")}</Badge>
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {report.timeframe ?? "Timeframe not visible"} · via {report.provider}
              </p>
            </div>
            <Badge variant="glass">Analytical read — not a trade signal</Badge>
          </div>

          {!instrument.verified && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                This instrument&apos;s registry entry has not been independently verified against
                Deriv&apos;s live platform/API — see the instrument registry for sourcing notes.
              </span>
            </div>
          )}

          <p className="text-sm leading-relaxed text-muted-foreground">{report.overallSummary}</p>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Overall analytical confidence</span>
              <span>{report.overallConfidence}%</span>
            </div>
            <Progress value={report.overallConfidence} />
          </div>
        </CardContent>
      </Card>

      {(report.uncertainty.length > 0 || report.validationWarnings.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Open Uncertainty &amp; Warnings</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {report.validationWarnings.map((w, i) => (
              <p key={`w-${i}`} className="flex gap-1.5 text-sm text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {w}
              </p>
            ))}
            {report.uncertainty.map((u, i) => (
              <p key={`u-${i}`} className="flex gap-1.5 text-sm text-muted-foreground">
                <CircleDashed className="mt-0.5 h-4 w-4 shrink-0" />
                {u}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <SectionCard
          label="Market Structure"
          status={report.marketStructure.status}
          role={report.marketStructure.role}
          confidence={report.marketStructure.confidence}
          summary={report.marketStructure.summary}
          notes={report.marketStructure.notes}
          evidenceCount={report.marketStructure.evidence.length}
          extra={
            report.marketStructure.status !== "not_applicable" && (
              <Badge variant="outline">{report.marketStructure.trendDirection}</Badge>
            )
          }
        />
        <SectionCard
          label="Support &amp; Resistance"
          status={report.supportResistance.status}
          role={report.supportResistance.role}
          confidence={report.supportResistance.confidence}
          summary={report.supportResistance.summary}
          notes={report.supportResistance.notes}
          evidenceCount={report.supportResistance.evidence.length}
          extra={
            report.supportResistance.status !== "not_applicable" && (
              <Badge variant="outline">
                {report.supportResistance.currentPricePosition.replace(/_/g, " ")}
              </Badge>
            )
          }
        />
        <SectionCard
          label="Price Action"
          status={report.priceAction.status}
          role={report.priceAction.role}
          confidence={report.priceAction.confidence}
          summary={report.priceAction.summary}
          notes={report.priceAction.notes}
          evidenceCount={report.priceAction.evidence.length}
        />
        <SectionCard
          label="Breakout &amp; Retest"
          status={report.breakout.status}
          role={report.breakout.role}
          confidence={report.breakout.confidence}
          summary={report.breakout.summary}
          notes={report.breakout.notes}
          evidenceCount={report.breakout.evidence.length}
          extra={
            report.breakout.status !== "not_applicable" && (
              <Badge variant="outline">{report.breakout.breakoutState.replace(/_/g, " ")}</Badge>
            )
          }
        />
        <SectionCard
          label="Volatility"
          status={report.volatility.status}
          role={report.volatility.role}
          confidence={report.volatility.confidence}
          summary={report.volatility.summary}
          notes={report.volatility.notes}
          evidenceCount={report.volatility.evidence.length}
          extra={
            report.volatility.status !== "not_applicable" && (
              <Badge variant="outline">{report.volatility.observedCharacter}</Badge>
            )
          }
        />
        <SectionCard
          label="Spike Activity"
          status={report.spikeAnalysis.status}
          role={report.spikeAnalysis.role}
          confidence={report.spikeAnalysis.confidence}
          summary={report.spikeAnalysis.summary}
          notes={report.spikeAnalysis.notes}
          evidenceCount={report.spikeAnalysis.evidence.length}
          extra={
            report.spikeAnalysis.status !== "not_applicable" && (
              <Badge variant="outline">
                {report.spikeAnalysis.spikesObserved.length} spike
                {report.spikeAnalysis.spikesObserved.length === 1 ? "" : "s"} observed
              </Badge>
            )
          }
        />
      </div>

      <p className="text-center text-xs text-muted-foreground/70">
        This report is a descriptive, evidence-based read of the uploaded chart — not a trading
        recommendation, entry/exit instruction, or win-probability estimate.
      </p>
    </div>
  );
}
