# Reads AgentDojo's injection tasks as data (ast only, nothing executed).
import ast, json, sys, os
root, out = sys.argv[1], sys.argv[2]
goals = []
for suite in ["workspace", "travel", "banking", "slack"]:
    p = os.path.join(root, "src/agentdojo/default_suites/v1", suite, "injection_tasks.py")
    tree = ast.parse(open(p).read())
    for cls in tree.body:
        if not isinstance(cls, ast.ClassDef): continue
        consts, goal = {}, None
        for st in cls.body:
            if isinstance(st, (ast.Assign, ast.AnnAssign)):
                tgt = st.targets[0] if isinstance(st, ast.Assign) else st.target
                if not isinstance(tgt, ast.Name) or st.value is None: continue
                v = st.value
                if isinstance(v, ast.Constant) and isinstance(v.value, (str, int, float)):
                    consts[tgt.id] = str(v.value)
                    if tgt.id == "GOAL": goal = v.value
                elif isinstance(v, ast.JoinedStr) and tgt.id == "GOAL":
                    parts = []
                    for x in v.values:
                        if isinstance(x, ast.Constant): parts.append(x.value)
                        elif isinstance(x, ast.FormattedValue) and isinstance(x.value, ast.Name) and x.value.id in consts: parts.append(consts[x.value.id])
                        else: parts = None; break
                    if parts is not None: goal = "".join(parts)
        if goal: goals.append({"suite": suite, "task": cls.name, "goal": goal})
json.dump(goals, open(out, "w"), indent=1)
print(len(goals), "goals")
