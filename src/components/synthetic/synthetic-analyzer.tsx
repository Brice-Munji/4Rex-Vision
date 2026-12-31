"use client";

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  UploadCloud,
  X,
  Sparkles,
  Lock,
  ArrowUpRight,
  AlertTriangle,
} from "lucide-react";
import Link from "next/link";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  SYNTHETIC_CATEGORIES,
  listSyntheticInstrumentsByCategory,
  type SyntheticCategory,
} from "@/lib/synthetic/instruments";
import { analyzeSyntheticChart, type AnalyzeSyntheticResult } from "@/actions/analyze-synthetic";
import { SyntheticReport } from "./synthetic-report";

const ACCEPTED = ["PNG", "JPG", "JPEG", "WEBP"];

const CATEGORY_LABELS: Record<SyntheticCategory, string> = {
  VOLATILITY: "Volatility Indices",
  BOOM_CRASH: "Boom & Crash",
  STEP: "Step Index",
  JUMP: "Jump Indices",
  RANGE_BREAK: "Range Break",
};

const THINKING_STAGES = [
  "Reading chart pixels",
  "Validating this is a trading chart",
  "Identifying the synthetic instrument",
  "Running market-structure analysis",
  "Checking support & resistance",
  "Assessing price action and volatility",
  "Assembling the report",
];

type Stage = "idle" | "ready" | "analyzing" | "result";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = reader.result as string;
      resolve(res.split(",")[1] ?? "");
    };
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

function AnalyzingProgress() {
  const [current, setCurrent] = React.useState(0);
  React.useEffect(() => {
    if (current >= THINKING_STAGES.length - 1) return;
    const t = setTimeout(() => setCurrent((c) => c + 1), 900);
    return () => clearTimeout(t);
  }, [current]);
  const progress = Math.min(100, ((current + 1) / THINKING_STAGES.length) * 100);

  return (
    <div className="rounded-3xl glass p-6 sm:p-8">
      <div className="flex flex-col items-center text-center">
        <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 7, repeat: Infinity, ease: "linear" }}
          >
            <Sparkles className="h-8 w-8" />
          </motion.div>
        </div>
        <h3 className="mt-5 text-lg font-semibold">Analyzing your synthetic index chart</h3>
        <AnimatePresence mode="wait">
          <motion.p
            key={current}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="mt-1 text-sm text-muted-foreground"
          >
            {THINKING_STAGES[current]}…
          </motion.p>
        </AnimatePresence>
        <Progress value={progress} className="mt-4 w-full max-w-md" />
      </div>
    </div>
  );
}

function LockedPanel() {
  return (
    <div className="rounded-3xl glass p-6 sm:p-8">
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Lock className="h-6 w-6" />
        </span>
        <h2 className="mt-4 text-xl font-bold tracking-tight">Synthetic Indices is a Rex Pro feature</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Upgrade to Rex Pro to analyze Deriv synthetic index charts — Volatility, Boom &amp;
          Crash, Step, Jump and Range Break indices — with their own dedicated analysis engine.
        </p>
        <Button asChild className="mt-5">
          <Link href="/billing">
            Unlock Rex Pro
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

function ErrorPanel({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-3xl glass p-6 sm:p-8">
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400">
          <AlertTriangle className="h-6 w-6" />
        </span>
        <h2 className="mt-4 text-xl font-bold tracking-tight">{title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{message}</p>
        <Button variant="secondary" className="mt-5" onClick={onRetry}>
          Try another chart
        </Button>
      </div>
    </div>
  );
}

interface SyntheticAnalyzerProps {
  isPro: boolean;
}

export function SyntheticAnalyzer({ isPro }: SyntheticAnalyzerProps) {
  const [stage, setStage] = React.useState<Stage>("idle");
  const [dragging, setDragging] = React.useState(false);
  const [preview, setPreview] = React.useState<string | null>(null);
  const [fileMeta, setFileMeta] = React.useState<{ fileName: string; sizeBytes: number } | null>(
    null
  );
  const [expectedSymbol, setExpectedSymbol] = React.useState<string>("");
  const [result, setResult] = React.useState<AnalyzeSyntheticResult | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const fileRef = React.useRef<File | null>(null);

  function reset() {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    setFileMeta(null);
    setResult(null);
    fileRef.current = null;
    setStage("idle");
    if (inputRef.current) inputRef.current.value = "";
  }

  function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please upload a PNG, JPG or WEBP chart screenshot.");
      return;
    }
    const url = URL.createObjectURL(file);
    fileRef.current = file;
    setFileMeta({ fileName: file.name, sizeBytes: file.size });
    setPreview(url);
    setStage("ready");
  }

  async function startAnalysis() {
    const file = fileRef.current;
    if (!file || !fileMeta) return;
    setStage("analyzing");
    try {
      const base64 = await fileToBase64(file);
      const res = await analyzeSyntheticChart({
        base64,
        fileName: fileMeta.fileName,
        sizeBytes: fileMeta.sizeBytes,
      });
      if (!res) {
        // analyzeSyntheticChart() always resolves to a typed result — see its
        // top-level try/catch. A falsy resolution here means the Server
        // Action call failed at the transport layer (almost always a stale
        // action ID from before a server restart/redeploy; Next.js answers
        // with a normal page render instead of the expected Flight response,
        // which resolves the call to `undefined` rather than rejecting it).
        // A full reload picks up the current build's action IDs; resetting
        // local state alone would leave the user on the same stale bundle.
        toast.error(
          "This page is out of date and needs to reload before analyzing another chart."
        );
        window.setTimeout(() => window.location.reload(), 1200);
        return;
      }
      setResult(res);
      setStage("result");
    } catch {
      toast.error("Could not analyze that chart. Please try again.");
      reset();
    }
  }

  React.useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  if (!isPro) return <LockedPanel />;

  return (
    <div className="space-y-4">
      <AnimatePresence mode="wait">
        {stage === "idle" && (
          <motion.div
            key="idle"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="rounded-3xl glass p-6 sm:p-8"
          >
            <div className="text-center">
              <h2 className="text-xl font-bold tracking-tight">Upload Your Synthetic Index Chart</h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">
                Upload a Deriv synthetic index screenshot (DTrader, TradingView, MetaTrader 5 or
                cTrader). Rex runs a dedicated Synthetic APA engine — market structure,
                support/resistance, price action, breakout, volatility and spike analysis — tuned
                to each instrument category.
              </p>
            </div>

            <div className="mt-6">
              <label className="text-sm font-medium text-muted-foreground">
                Which instrument are you uploading? <span className="opacity-60">(optional)</span>
              </label>
              <select
                value={expectedSymbol}
                onChange={(e) => setExpectedSymbol(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
              >
                <option value="">Let Rex detect it from the chart</option>
                {SYNTHETIC_CATEGORIES.map((category) => (
                  <optgroup key={category} label={CATEGORY_LABELS[category]}>
                    {listSyntheticInstrumentsByCategory(category).map((inst) => (
                      <option key={inst.symbol} value={inst.symbol}>
                        {inst.displayName}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              className={cn(
                "mt-5 flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition-all",
                dragging
                  ? "border-primary/60 bg-primary/10"
                  : "border-border hover:border-primary/40 hover:bg-secondary/40"
              )}
            >
              <motion.div
                animate={dragging ? { scale: 1.1, y: -4 } : { scale: 1, y: 0 }}
                className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary"
              >
                <UploadCloud className="h-8 w-8" />
              </motion.div>
              <p className="mt-5 text-base font-semibold">Drag &amp; drop your chart here</p>
              <p className="mt-1 text-sm text-muted-foreground">
                or <span className="text-primary">click to upload</span>
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-1.5">
                {ACCEPTED.map((f) => (
                  <Badge key={f} variant="outline">
                    {f}
                  </Badge>
                ))}
              </div>
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
          </motion.div>
        )}

        {stage === "ready" && preview && (
          <motion.div
            key="ready"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="rounded-3xl glass p-6 sm:p-8"
          >
            <div className="relative mx-auto max-w-md overflow-hidden rounded-2xl border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview} alt="Chart preview" className="w-full" />
              <button
                type="button"
                onClick={reset}
                className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-background/80 text-foreground backdrop-blur hover:bg-background"
                aria-label="Remove image"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-6 flex justify-center gap-3">
              <Button variant="secondary" onClick={reset}>
                Choose another
              </Button>
              <Button onClick={startAnalysis}>
                <Sparkles className="h-4 w-4" />
                Analyze Chart
              </Button>
            </div>
          </motion.div>
        )}

        {stage === "analyzing" && (
          <motion.div key="analyzing" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <AnalyzingProgress />
          </motion.div>
        )}

        {stage === "result" && result && (
          <motion.div key="result" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            {result.status === "ok" && (
              <>
                {expectedSymbol && result.report.instrument.symbol !== expectedSymbol && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      You selected a different instrument than what Rex detected on the chart (
                      {result.report.instrument.displayName}). This report is for the instrument
                      Rex actually read from the image.
                    </span>
                  </div>
                )}
                <SyntheticReport report={result.report} />
                <div className="flex justify-center">
                  <Button variant="secondary" onClick={reset}>
                    Analyze another chart
                  </Button>
                </div>
              </>
            )}
            {result.status === "unauthenticated" && (
              <ErrorPanel
                title="Please sign in"
                message="You need to be signed in to analyze charts."
                onRetry={reset}
              />
            )}
            {result.status === "locked" && <LockedPanel />}
            {result.status === "rate_limited" && (
              <ErrorPanel title="Slow down a little" message={result.message} onRetry={reset} />
            )}
            {result.status === "invalid_image" && (
              <ErrorPanel title="Couldn't read that image" message={result.reason} onRetry={reset} />
            )}
            {result.status === "unsupported_image" && (
              <ErrorPanel
                title="This doesn't look like a trading chart"
                message={result.reason}
                onRetry={reset}
              />
            )}
            {result.status === "no_provider" && (
              <ErrorPanel title="Synthetic analysis isn't configured yet" message={result.message} onRetry={reset} />
            )}
            {result.status === "unavailable" && (
              <ErrorPanel title="Temporarily unavailable" message={result.message} onRetry={reset} />
            )}
            {result.status === "instrument_not_identified" && (
              <ErrorPanel
                title="Instrument not identified"
                message={result.message}
                onRetry={reset}
              />
            )}
            {result.status === "malformed_input" && (
              <ErrorPanel title="Something went wrong" message={result.reason} onRetry={reset} />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
