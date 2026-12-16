import { Card } from "@/components/ui/card";
import { Layers3, UserRoundCheck, Users, ShieldCheck, ShieldAlert } from "lucide-react";
export function AgentMasterOverview({ crmCount, legacyCount }: { crmCount: number; legacyCount: number | null }) {
  const items = [
    { name:"CRM Agents", val: String(crmCount), icon:Users, cl:"text-blue-700 bg-blue-50" },
    { name:"Old Portal Agents", val:legacyCount===null?"Loading…":String(legacyCount), icon:Layers3, cl:"text-indigo-700 bg-indigo-50" },
    { name:"Portal Registrations", val:"See registrations", icon:UserRoundCheck, cl:"text-cyan-700 bg-cyan-50" },
    { name:"Login access", val:"Provisioning pending", icon:ShieldCheck, cl:"text-emerald-700 bg-emerald-50" },
    { name:"Blocked access", val:"Backend enforcement required", icon:ShieldAlert, cl:"text-red-700 bg-red-50" },
  ];
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" data-emp-feature="agent-master-overview-v89">{items.map(item=><Card key={item.name} className="flex min-h-24 items-start gap-3 border-slate-200 p-4 shadow-sm"><div className={`rounded-lg p-2 ${item.cl}`}><item.icon className="h-5 w-5"/></div><div className="min-w-0"><p className="text-xs text-muted-foreground">{item.name}</p><p className="mt-1 break-words text-base font-bold text-slate-900">{item.val}</p></div></Card>)}</div>;
}
