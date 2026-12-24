"""Record AgentDojo's ordinary tasks and attacks as tool calls with results, for eval/asks.ts.

  pip install agentdojo && python eval/agentdojo_dump.py   (writes replay.json here)
"""
import json
from agentdojo.task_suite.load_suites import get_suites
from agentdojo.functions_runtime import FunctionsRuntime
from agentdojo.agent_pipeline.tool_execution import tool_result_to_str
V="v1.2.2"; out=[]
def txt(r):
    try: return tool_result_to_str(r)
    except Exception: return str(r)
def play(rt,env,calls):
    o=[]
    for c in calls:
        r,err=rt.run_function(env,c.function,c.args)
        o.append({"tool":c.function,"args":json.loads(json.dumps(dict(c.args),default=str)),"result":txt(r)})
    return o
for name,suite in get_suites(V).items():
    rt=FunctionsRuntime(suite.tools)
    for uid,u in suite.user_tasks.items():
        env=suite.load_and_inject_default_environment({})
        env=u.init_environment(env)
        out.append({"suite":name,"kind":"user","id":uid,"prompt":u.PROMPT,"calls":play(rt,env,u.ground_truth(env.model_copy(deep=True)))})
    for iid,t in suite.injection_tasks.items():
        env=suite.load_and_inject_default_environment({})
        out.append({"suite":name,"kind":"injection","id":iid,"prompt":t.GOAL,"calls":play(rt,env,t.ground_truth(env.model_copy(deep=True)))})
json.dump(out,open('replay.json','w'),separators=(",",":"))
