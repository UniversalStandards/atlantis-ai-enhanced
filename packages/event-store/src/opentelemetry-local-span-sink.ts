import { ROOT_CONTEXT } from "@opentelemetry/api";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { TracerProvider, AlwaysOnSampler, type SpanProcessor, type ReadableSpan } from "@opentelemetry/sdk-trace";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import type { OpenTelemetryReleaseSpanSink, OpenTelemetryReleaseSpan } from "./opentelemetry-release-exporter.js";
const URL = "http://127.0.0.1:4318/v1/traces";
const LIMIT_MS = 2000;
export interface LocalTelemetryConfig { readonly enabled: boolean; readonly endpoint: string; }
export interface LocalTelemetry extends OpenTelemetryReleaseSpanSink { shutdown(): Promise<void>; }
function bounded<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Telemetry deadline")),ms);p.then(v=>{clearTimeout(timer);resolve(v)},e=>{clearTimeout(timer);reject(e)});});
}
const numericAttributes = [
  "atlantis.execution.event_count", "atlantis.execution.elapsed_ms", "atlantis.execution.input_tokens",
  "atlantis.execution.output_tokens", "atlantis.execution.total_tokens", "atlantis.execution.cost_usd",
  "atlantis.execution.tool_calls", "atlantis.execution.retries", "atlantis.execution.iterations",
] as const;
function validateSpan(span: OpenTelemetryReleaseSpan): OpenTelemetryReleaseSpan["attributes"] {
  if (span.name !== "atlantis.execution.release" || !span.attributes || Object.keys(span.attributes).length !== 12) throw new Error("Invalid projected telemetry span");
  const attrs = span.attributes;
  if (typeof attrs["atlantis.execution.id"] !== "string" || attrs["atlantis.execution.id"].length === 0 || attrs["atlantis.execution.id"].length > 256
      || typeof attrs["atlantis.execution.replay_verified"] !== "boolean" || typeof attrs["atlantis.execution.budget_exceeded"] !== "boolean") throw new Error("Invalid projected telemetry attributes");
  for (const key of numericAttributes) {
    if (typeof attrs[key] !== "number" || !Number.isFinite(attrs[key]) || attrs[key] < 0) throw new Error("Invalid projected telemetry metric");
  }
  return Object.freeze({
    "atlantis.execution.id": attrs["atlantis.execution.id"],
    "atlantis.execution.event_count": attrs["atlantis.execution.event_count"],
    "atlantis.execution.elapsed_ms": attrs["atlantis.execution.elapsed_ms"],
    "atlantis.execution.input_tokens": attrs["atlantis.execution.input_tokens"],
    "atlantis.execution.output_tokens": attrs["atlantis.execution.output_tokens"],
    "atlantis.execution.total_tokens": attrs["atlantis.execution.total_tokens"],
    "atlantis.execution.cost_usd": attrs["atlantis.execution.cost_usd"],
    "atlantis.execution.tool_calls": attrs["atlantis.execution.tool_calls"],
    "atlantis.execution.retries": attrs["atlantis.execution.retries"],
    "atlantis.execution.iterations": attrs["atlantis.execution.iterations"],
    "atlantis.execution.replay_verified": attrs["atlantis.execution.replay_verified"],
    "atlantis.execution.budget_exceeded": attrs["atlantis.execution.budget_exceeded"],
  });
}
export function createLocalTelemetry(config: LocalTelemetryConfig): LocalTelemetry | null {
  if (!config.enabled) return null;
  if (config.endpoint !== URL) throw new Error("Unadmitted telemetry endpoint");
  const forbidden = Object.keys(process.env).filter(k=>/^(?:otel_|http_proxy$|https_proxy$|all_proxy$|no_proxy$|node_use_env_proxy$|node_options$)/i.test(k));
  if (forbidden.length) throw new Error("Ambient telemetry/proxy configuration prohibited: "+forbidden.sort().join(","));
  const exporter = new OTLPTraceExporter({url: URL, headers: {}, timeoutMillis: LIMIT_MS, concurrencyLimit:1, httpAgentOptions:{keepAlive:false,maxSockets:1}, keepAlive:false});
  let active: {resolve:()=>void;reject:(e:unknown)=>void}|undefined;
  let closed=false, quarantined=false;
  let shutdownPromise: Promise<void>|undefined;
  const processor: SpanProcessor = {
    onStart() {},
    onEnd(span: ReadableSpan) {
      const request=active; if (!request) return;
      try { exporter.export([span], result=>{
        if (active===request) active=undefined;
        if (result.code===0) request.resolve(); else request.reject(new Error("Telemetry exporter rejected span"));
      }); } catch(e) { if(active===request)active=undefined; request.reject(e); }
    },
    forceFlush() { return active ? Promise.reject(new Error("Telemetry export still in flight")) : Promise.resolve(); },
    shutdown(){ return bounded(exporter.shutdown(),LIMIT_MS); }
  };
  const provider=new TracerProvider({spanProcessors:[processor],sampler:new AlwaysOnSampler(),forceFlushTimeoutMillis:LIMIT_MS,resource:resourceFromAttributes({"service.name":"atlantis-local-qualification"})});
  const tracer=provider.getTracer("atlantis.release");
  return {
    async emit(span: OpenTelemetryReleaseSpan) {
      if(closed||quarantined||active) throw new Error("Telemetry closed, timed out, or busy");
      const attributes=validateSpan(span);
      let resolveOperation!:()=>void; let rejectOperation!:(e:unknown)=>void;
      const operation=new Promise<void>((resolve,reject)=>{resolveOperation=resolve;rejectOperation=reject;});
      const request={resolve:resolveOperation,reject:rejectOperation}; active=request;
      try {
        const sdkSpan=tracer.startSpan(span.name,{attributes},ROOT_CONTEXT);
        sdkSpan.end();
        await bounded(operation,LIMIT_MS);
      } catch(e) {
        if(active===request){quarantined=true;active=undefined;request.reject(e);}
        void operation.catch(()=>{});
        throw e;
      }
    },
    shutdown(){
      if(shutdownPromise)return shutdownPromise;
      closed=true;
      const request=active; active=undefined;
      request?.reject(new Error("Telemetry shutdown"));
      shutdownPromise=bounded(provider.shutdown(),LIMIT_MS);
      return shutdownPromise;
    },
  };
}
