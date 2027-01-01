import { it, expect } from "vitest";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { performance } from "node:perf_hooks";
import type { ExecutionUsage } from "@atlantis/contracts";
import { DurableSnapshotEventStore, InMemoryAtomicSnapshotStorage } from "../src/index.js";
import { DurableExecutionEventSink } from "../src/execution-event-sink.js";
import { GovernedTaskEntrypoint, TaskEntrypoint } from "../src/task-entrypoint.js";
import { projectExecutionReleaseEvidence } from "../src/execution-release-evidence.js";
import { ExecutionReleaseArtifactRepository } from "../src/execution-release-artifact-store.js";
import { exportExecutionReleaseTelemetry, projectExecutionReleaseTelemetry } from "../src/execution-release-telemetry.js";
import { OpenTelemetryExecutionReleaseExporter, projectOpenTelemetryReleaseSpan } from "../src/opentelemetry-release-exporter.js";
import { createLocalTelemetry, type LocalTelemetry } from "../src/opentelemetry-local-span-sink.js";
const url="http://127.0.0.1:4318/v1/traces";
const hash=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
const until=async(predicate:()=>boolean,ms=5000)=>{const end=performance.now()+ms;while(!predicate()){if(performance.now()>end)throw new Error("bounded readiness/observation timeout");await sleep(30);}};
it.skipIf(process.env.ATLANTIS_OTEL_TEST!=="1")("real local Collector and governed execution non-authority pilot",async()=>{
  const root=process.env.ATLANTIS_OTEL_ROOT!;
  if(!root?.startsWith("/"))throw new Error("absolute isolated root required");
  const checkout=fileURLToPath(new URL("../../../",import.meta.url));
  const checkoutHead=execFileSync("git",["rev-parse","HEAD"],{cwd:checkout,encoding:"utf8",timeout:3000}).trim();
  if(!/^[0-9a-f]{40}$/u.test(checkoutHead))throw new Error("Unknown checkout revision");
  const lockDigest=hash(readFileSync(checkout+"/pnpm-lock.yaml"));
  const adapterDigest=hash(readFileSync(new URL("../src/opentelemetry-local-span-sink.ts",import.meta.url)));
  const runnerDigest=hash(readFileSync(new URL(import.meta.url)));
  const binaryDigest=hash(readFileSync(root+"/otelcol"));
  const configDigest=hash(readFileSync(root+"/collector.yaml"));
  if(binaryDigest!=="5ba82969da123a444b1bdcff87559a8e302e5a67885a468bc9edb7b281b66086" || configDigest!=="a884fd10b3a2d6441b72cd889e0f2537e2b730bed3c199f6176728593b3e68f4") throw new Error("Unadmitted collector executable or configuration");
  const run=root+"/run";mkdirSync(run,{mode:0o700});
  const budget={maxToolCalls:0,maxRetries:0,maxIterations:2,maxTokens:0,maxDurationMs:0,maxCostUsd:0};
  const storage=new InMemoryAtomicSnapshotStorage();
  const sink=new DurableExecutionEventSink(new DurableSnapshotEventStore(storage));
  let stepCalls=0,event=0,usage:ExecutionUsage|undefined;
  const entry=new GovernedTaskEntrypoint({
    authorize:r=>({allowed:r.userId==="qualification"&&r.workflowId==="local-once"}),
    taskEntrypoint:new TaskEntrypoint({eventSink:sink,nextExecutionId:()=>"otel-jan1-governed-once",nextEventId:()=>`otel-event-${++event}`,
      resolveWorkflow:id=>id==="local-once"?{id,version:"1",steps:[{id:"write",description:"One harmless isolated file write",execute:async(value,c)=>{
        stepCalls++;usage=c.usage;writeFileSync(run+"/protected-operation.txt",String(value),{flag:"wx",mode:0o600});return "written";
      }}]}:undefined}),
  });
  const result=await entry.submit({workflowId:"local-once",userId:"qualification",input:"approved-local-pilot",budget});
  expect(result.output).toBe("written");expect(stepCalls).toBe(1);expect(usage?.iterations).toBe(1);
  const trace=sink.readExecution(result.executionId);expect(trace.at(-1)?.type).toBe("execution.completed");
  const authoritative=projectExecutionReleaseEvidence({events:trace,budget,usage:usage!,replayFixture:{fixtureId:"actual-governed-otel-replay",events:trace,budget,usage:usage!}});
  const artifactPath=run+"/authoritative-release.json";
  const repo=new ExecutionReleaseArtifactRepository({
    put:(_id,bytes)=>{try{writeFileSync(artifactPath,bytes,{flag:"wx",mode:0o600});return true;}catch{return false;}},
    get:()=>existsSync(artifactPath)?readFileSync(artifactPath,"utf8"):null,
  });
  const bytes=repo.save("release-artifact",authoritative);
  const snapshot=()=>({release:hash(readFileSync(artifactPath)),execution:hash(JSON.stringify(sink.readExecution(result.executionId))),evidence:hash(JSON.stringify(authoritative)),operation:hash(readFileSync(run+"/protected-operation.txt")),stepCalls});
  const before=snapshot();const scenarios:unknown[]=[];const shutdownOutcomes:{elapsedMs:number,error:string|null}[]=[];
  const expected=projectOpenTelemetryReleaseSpan(projectExecutionReleaseTelemetry(authoritative));
  let collector:ChildProcess|undefined,fault:Server|undefined,local:LocalTelemetry|null=null,logs="",requests=0;
  const spanCount=()=>(logs.match(/^\s*Name\s*:\s*atlantis\.execution\.release\s*$/gm)??[]).length;
  const stopCollector=async()=>{
    if(!collector)return;const child=collector;collector=undefined;
    if(child.pid===undefined)return; // A failed spawn has no child process to terminate.
    if(child.exitCode===null&&child.signalCode===null){child.kill("SIGTERM");try{await until(()=>child.exitCode!==null||child.signalCode!==null,3000);}catch{child.kill("SIGKILL");await until(()=>child.exitCode!==null||child.signalCode!==null,3000);}}
  };
  const startCollector=async()=>{
    logs="";collector=spawn(root+"/otelcol",["--config",root+"/collector.yaml"],{env:{PATH:"/usr/bin:/bin",HOME:root+"/run",TZ:"UTC"},stdio:["ignore","pipe","pipe"]});
    const child=collector; let spawnError:Error|undefined;
    child.once("error",error=>{spawnError=error;});
    child.stdout?.on("data",d=>{logs+=String(d);});child.stderr?.on("data",d=>{logs+=String(d);});
    await until(()=>spawnError!==undefined||child.exitCode!==null||logs.includes("Everything is ready")||logs.includes("Begin running and processing data"));
    if(spawnError)throw new Error("Collector spawn failed: "+(spawnError as Error).message);
    expect(child.exitCode).toBe(null);
  };
  const closeFault=async()=>{if(!fault)return;const f=fault;fault=undefined;f.closeAllConnections();await new Promise<void>((resolve,reject)=>f.close(e=>e?reject(e):resolve()));};
  const startFault=async(mode:"reject"|"timeout"|"malformed")=>{
    requests=0;fault=createServer((req,res)=>{requests++;req.resume();if(mode==="reject"){res.writeHead(400);res.end("rejected");}else if(mode==="malformed"){res.writeHead(200,{"content-type":"application/x-protobuf"});res.end(Buffer.from([0xff,0xff,0xff]));}});
    await new Promise<void>((resolve,reject)=>{fault!.once("error",reject);fault!.listen(4318,"127.0.0.1",resolve);});
  };
  const create=()=>{const s=createLocalTelemetry({enabled:true,endpoint:url});if(!s)throw new Error("enabled sink missing");return s;};
  const closeLocal=async()=>{if(!local)return;const current=local;local=null;const start=performance.now();let error:string|null=null;try{await current.shutdown();}catch(e){error=e instanceof Error?e.message:String(e);}const elapsedMs=Math.ceil(performance.now()-start);shutdownOutcomes.push({elapsedMs,error});expect(elapsedMs).toBeLessThan(2700);return error;};
  const emit=async(s:LocalTelemetry)=>exportExecutionReleaseTelemetry(authoritative,new OpenTelemetryExecutionReleaseExporter(s));
  const scenario=async(name:string,runScenario:()=>Promise<Record<string,unknown>>)=>{
    const start=performance.now();try{const value=await runScenario();const after=snapshot();expect(after).toEqual(before);expect(repo.load("release-artifact")).toBe(bytes);scenarios.push({name,passed:true,elapsedMs:Math.ceil(performance.now()-start),...value,before,after});}
    catch(e){scenarios.push({name,passed:false,error:e instanceof Error?e.message:String(e),before,after:snapshot()});throw e;}
  };
  const checkReceiver=async(n:number)=>{
    await until(()=>spanCount()>=n);
    expect(spanCount()).toBe(n);
    expect(logs).toContain("service.name: Str(atlantis-local-qualification)");
    expect(logs).not.toContain("unknown_service:");
    const blocks=logs.split(/^\s*Span #\d+\s*$/gm).slice(1).filter(b=>/^\s*Name\s*:\s*atlantis\.execution\.release\s*$/m.test(b));
    expect(blocks).toHaveLength(n);
    for (const block of blocks) {
      const attrLines=block.match(/^Attributes:\r?\n((?:[ \t]+-> [^\r\n]+\r?\n?)+)/m)?.[1]?.trim().split(/\r?\n/).map(line=>line.trim());
      expect(attrLines).toHaveLength(12);
      for(const [key,val] of Object.entries(expected.attributes)){
      const type=typeof val==="string"?"Str":typeof val==="boolean"?"Bool":Number.isInteger(val)?"Int":"Double";
      // SDK chooses OTLP integer for exact integer numeric values.
      expect(attrLines).toContain(`-> ${key}: ${type}(${val})`);
      }
    }
  };
  let success=false;
  try {
    await scenario("disabled",async()=>{expect(createLocalTelemetry({enabled:false,endpoint:url})).toBeNull();return {noExporter:true};});
    await scenario("substitution",async()=>{expect(()=>createLocalTelemetry({enabled:true,endpoint:"http://127.0.0.1:4319/v1/traces"})).toThrow("Unadmitted");process.env.OTEL_EXPORTER_OTLP_HEADERS="synthetic-untrusted-header";try{expect(()=>create()).toThrow("Ambient");}finally{delete process.env.OTEL_EXPORTER_OTLP_HEADERS;}return {rejectedBeforeTransport:true};});
    await startCollector();
    await scenario("attribute-substitution",async()=>{local=create();await expect(local.emit({...expected,attributes:{...expected.attributes,unexpectedField:"synthetic-blocked"}} as typeof expected)).rejects.toThrow("Invalid projected");expect(spanCount()).toBe(0);expect(await closeLocal()).toBeNull();return {role:"input-boundary",rejectedBeforeTransport:true};});
    await scenario("healthy",async()=>{local=create();const r=await emit(local);expect(r.exported).toBe(true);await checkReceiver(1);expect(await closeLocal()).toBeNull();return {transportAccepted:true,receiverObserved:true,receiverLogHash:hash(logs)};});
    await scenario("duplicate",async()=>{local=create();expect((await emit(local)).exported).toBe(true);await checkReceiver(2);expect(await closeLocal()).toBeNull();return {receiverSpans:2,operationCalls:stepCalls};});
    writeFileSync(run+"/collector-first.log",logs,{flag:"wx"});
    await stopCollector();
    await scenario("unavailable",async()=>{local=create();expect((await emit(local)).exported).toBe(false);await closeLocal();return {contained:true};});
    await startFault("reject");
    await scenario("payload-rejection",async()=>{local=create();expect((await emit(local)).exported).toBe(false);await closeLocal();expect(requests).toBe(1);return {requests,contained:true};});
    await closeFault();
    await startFault("timeout");
    await scenario("timeout",async()=>{local=create();const start=performance.now();expect((await emit(local)).exported).toBe(false);expect(performance.now()-start).toBeLessThan(2700);await closeLocal();expect(requests).toBe(1);return {contained:true,requests};});
    await closeFault();
    await scenario("exporter-exception",async()=>{const r=await exportExecutionReleaseTelemetry(authoritative,new OpenTelemetryExecutionReleaseExporter({emit(){throw new Error("injected local exporter exception");}}));expect(r.exported).toBe(false);return {componentInjection:true,contained:true};});
    await startFault("timeout");
    await scenario("shutdown-race",async()=>{local=create();const pending=emit(local);await until(()=>requests===1,1000);expect((await emit(local)).exported).toBe(false);expect(requests).toBe(1);const shutting=local.shutdown();expect(local.shutdown()).toBe(shutting);await closeLocal();expect((await pending).exported).toBe(false);return {contained:true,requests,busyRejected:true,idempotentShutdown:true};});
    await closeFault();
    await startFault("malformed");
    await scenario("malformed-ack",async()=>{local=create();const r=await emit(local);await closeLocal();expect(requests).toBe(1);return {transportAccepted:r.exported,receiverObservation:false,warning:"SDK callback is transport acceptance, not receiver proof"};});
    await closeFault();
    await startCollector();
    await scenario("recovery",async()=>{local=create();expect((await emit(local)).exported).toBe(true);await checkReceiver(1);expect(await closeLocal()).toBeNull();return {receiverObserved:true,receiverLogHash:hash(logs)};});
    writeFileSync(run+"/collector-recovery.log",logs,{flag:"wx"});success=true;
  }finally{
    const teardownErrors:string[]=[];
    for(const [name,cleanup] of [["sink",closeLocal],["fault-server",closeFault],["collector",stopCollector]] as const){
      try { await cleanup(); } catch(e) { teardownErrors.push(name+": "+(e instanceof Error?e.message:String(e))); }
    }
    writeFileSync(run+"/collector-last.log",logs,{flag:"wx"});
    for(const [index,outcome] of shutdownOutcomes.entries())if(outcome.error!==null)teardownErrors.push("sink shutdown "+index+": "+outcome.error);
    const teardown=teardownErrors.length===0;
    writeFileSync(run+"/telemetry-evidence.json",JSON.stringify({checkoutHead,lockDigest,adapterDigest,runnerDigest,candidate:"otel-local-day7-v1",binaryDigest,configDigest,approval:"isolated-owner-approved-pilot",execution:result.executionId,expected,artifactHash:hash(bytes),before,after:snapshot(),scenarios,shutdownOutcomes,success:success&&teardown,teardown,teardownErrors,fullReleaseReadinessClaim:false},null,2)+"\n",{flag:"wx",mode:0o600});
    if(!teardown)throw new Error("Pilot teardown failed: "+teardownErrors.join("; "));
  }
},45000);
