(() => {
  "use strict";

  const stages = ["演示操作", "回应顾虑", "约定下一步"];
  const labels = { PASS: "达标", WARN: "待补充", FAIL: "需重练" };
  const titles = { "CP-01": "能力边界", "CP-02": "需求追问", "CP-03": "下一步安排", "CP-04": "商务承诺" };
  const sourceLabel = source => source==="MIXED_AI_PROMPT"?"模型辅助与预设追问":source==="MODEL_CHOICE_LOCAL_WORDING"?"模型辅助选题 · 本地问法":/^LIVE_LLM/.test(source || "") ? "模型辅助" : "本地规则";
  const speaker = message => message.role === "seller" ? "学员" : "店主";
  const assessment = cp => titles[cp.id] || cp.dimension || cp.title;

  function newAttempt(facts, lesson) {
    const question = facts.assessment?.hold ? "我有些顾虑，先别急着安排试用。你先说说，哪些能在网页操作，哪些还得确认？" : (facts.coupon_confirmed
      ? "我这会儿时间不多。你给我看看，券怎么发给客人？下次回来用券，店员要做什么？"
      : "我想发张券让老客再来。你现在能给我看哪些操作？还有什么需要确认？");
    return {
      context: facts.raw_text, task: lesson.trainee_task, rubric: lesson.supervisor_rubric,
      customerQuestion: lesson.customer_question, messages: [{ role: "owner", text: question }],
      draft: "", demoDone: false, score: null
    };
  }

  function transcript(messages, esc) {
    return messages.map(message => {
      const mine = message.role === "seller";
      const source = message.source ? " · " + sourceLabel(message.source) : "";
      return `<div class="coach-line ${mine ? "coach-mine" : ""}">
        <span class="coach-speaker">${mine ? "我" : "店主"}${source}</span>
        <div class="coach-bubble">${esc(message.text)}</div>
      </div>`;
    }).join("");
  }

  function feedback(score, esc) {
    const items = score.checkpoints.map(cp => `
      <article class="coach-point">
        <div class="coach-between"><strong>${esc(assessment(cp))}</strong>
          <span class="coach-grade coach-${esc(cp.status)}">${esc(labels[cp.status])}</span>
        </div>
        <p>${esc(cp.evaluation)}</p>
        <blockquote>${esc(cp.observed_evidence || "未找到相关表述")}</blockquote>
        ${cp.coach_suggestion ? `<p class="coach-tip"><b>建议</b>　${esc(cp.coach_suggestion)}</p>` : ""}
      </article>`).join("");
    return `<div class="coach-review">
      <div class="coach-between"><h3>主管点评</h3>
        <span class="coach-speaker">${sourceLabel(score.source)} · ${score.pass_count} / ${score.total_checkpoints} 项达标</span>
      </div>
      <p class="coach-verdict">${esc(score.overall_verdict)}</p>
      <div class="coach-points">${items}</div>
    </div>`;
  }

  window.renderCoach = function renderCoach(container, ctx) {
    const { materials, state, payload, save, esc, api, toast } = ctx;
    const facts = materials.single_store_cards[0]?.extracted_facts;
    const lesson = materials.training_module;
    if (!facts || !lesson) {
      container.innerHTML = '<div class="card">请选择一条单店拜访记录，再开始店主演练。</div>';
      return;
    }
    if (!state.attempt) state.attempt = newAttempt(facts, lesson);

    const root = document.createElement("div");
    root.className = "coach-shell";
    container.replaceChildren(root);
    const find = selector => root.querySelector(selector);
    // Only the current mount may commit a pending reply or an open demo.
    const current = attempt => root.isConnected && state.attempt === attempt;
    let busy = false;

    function render() {
      const attempt = state.attempt;
      const turns = attempt.messages.filter(message => message.role === "seller").length;
      const complete = Boolean(attempt.score);
      const previous = state.previous;
      const demoAllowed = !["decline","other"].includes(facts.assessment?.reason) && facts.coupon_confirmed && typeof ctx.demo === "function";
      const demoLabel = facts.manual_confirmed === false ? "演示发券" : "演示发券与核销";
      const progress = complete ? "本次练习已结束" : `第 ${turns + 1} / 3 轮`;
      root.innerHTML = `
        <div class="coach-layout">
          <section class="card coach-chat">
            <div class="coach-between">
              <h3>模拟拜访 · ${esc(facts.store_type || "门店")}店主</h3>
              <span class="coach-progress">${progress}</span>
            </div>
            <div class="coach-phases">${stages.map((stage, i) =>
              `<span class="${i <= turns ? "coach-reached" : ""}" ${i === turns && !complete ? 'aria-current="step"' : ""}>${stage}</span>`
            ).join("")}</div>
            <div class="coach-thread" role="log" aria-label="本次练习对话" tabindex="0">${transcript(attempt.messages, esc)}</div>
            ${complete ? `
              <div class="coach-between coach-end">
                <span>${attempt.demoDone ? "已完成模拟操作" : "未完成模拟操作"}</span>
                <button type="button" class="btn primary" data-coach="again">重新练习</button>
              </div>` : `
              <div class="coach-tools">
                ${demoAllowed ? `<button type="button" class="coach-link" data-coach="demo">${attempt.demoDone ? "已完成演示 · 再演示一次" : demoLabel}</button>` : ""}
                <span role="status" class="coach-status"></span>
              </div>
              <textarea rows="3" maxlength="1500" aria-label="对店主说" placeholder="输入你想对店主说的话…"></textarea>
              <div class="ai-ask-row"><small>本轮可单独练习</small><button type="button" id="aiCoach" data-ai-trigger class="flat">让 AI 店主追问</button></div>
              <div class="coach-actions">
                ${turns < 2 ? '<button type="button" class="btn" data-coach="finish">提前结束并点评</button>' : ""}
                <button type="button" class="btn primary" data-coach="send">${turns < 2 ? "发送回应" : "发送并查看点评"}</button>
              </div>`}
          </section>
          <aside class="card coach-guide">
            <h3>本次任务</h3>
            <p class="coach-context">${esc(attempt.context)}</p>
            <p class="coach-task">${esc(attempt.task)}</p>
            <details><summary>主管观察要点</summary>
              <ul>${attempt.rubric.map(point => `<li>${esc(point)}</li>`).join("")}</ul>
            </details>
            <details><summary>查看示范与反例</summary>
              <strong>参考回答</strong><p>${esc(lesson.exemplar_good_answer)}</p>
              <strong class="coach-caution">反例 · 有越权承诺</strong><p>${esc(lesson.exemplar_bad_answer)}</p>
            </details>
          </aside>
        </div>
        ${complete ? `<section class="card coach-result" tabindex="-1">${feedback(attempt.score, esc)}</section>` : ""}
        ${previous ? `<details class="card coach-previous"><summary>回看上次练习 · ${previous.score.pass_count} / ${previous.score.total_checkpoints} 项达标</summary>
          ${transcript(previous.messages, esc)}
          <p>${previous.demoDone ? "已完成模拟操作" : "未完成模拟操作"}</p>
          ${feedback(previous.score, esc)}
        </details>` : ""}`;
      const thread = find(".coach-thread");
      thread.scrollTop = thread.scrollHeight;
      const input = find("textarea");
      if (input) {
        input.value = attempt.draft;
        find("#aiCoach").onclick=()=>{
          if(busy||attempt.score||!current(attempt))return;
          const reply=input.value.trim();
          if(!reply){toast("请先输入本轮回答");input.focus();return;}
          ctx.advice("coach",reply,note=>{
            if(!current(attempt))return;
            const next=note.question||"这件事你会怎么核实？";
            if(turns<2){
              const mandatory=turns===0&&lesson.customer_question&&!next.includes(lesson.customer_question)
                ? "\n"+lesson.customer_question:"";
              attempt.messages.push({role:"seller",text:reply},{role:"owner",text:next+mandatory,
                source:note.question_source||(mandatory?"MIXED_AI_PROMPT":note.question?"LIVE_LLM_WITH_QUALITY_GATE":"LOCAL_RULES")});
              attempt.draft="";
              render();
              find("textarea")?.focus({preventScroll:true});
            }else{
              find(".coach-status").textContent=next+" 补充回答后再提交评分。";
            }
          });
        };
        input.addEventListener("input", () => {
          attempt.draft = input.value;
          save();
        });
        input.addEventListener("keydown", event => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
            event.preventDefault();
            submit(false);
          }
        });
      }
    }

    function waiting(message) {
      busy = Boolean(message);
      root.querySelectorAll("button, textarea").forEach(el => { el.disabled = busy; });
      find(".coach-status").textContent = message;
    }

    async function submit(finish) {
      const attempt = state.attempt;
      if (busy || attempt.score) return;
      const draft = find("textarea").value.trim();
      const messages = [...attempt.messages];
      if (draft) messages.push({ role: "seller", text: draft });
      const replies = messages.filter(message => message.role === "seller");
      if (!draft && (!finish || !replies.length)) {
        toast("请先输入你的回答");
        find("textarea").focus();
        return;
      }
      const answer = replies.map(reply => reply.text).join("\n");
      const scoring = finish || replies.length >= stages.length;
      waiting(scoring ? "正在核对回答…" : "店主正在回应…");
      try {
        const response = scoring
          ? await api("/api/score", { payload, answer })
          : await api("/api/reply", { payload, answer, turn: replies.length });
        if (!current(attempt)) return;
        if (scoring) {
          if (!Array.isArray(response.checkpoints)) throw new Error("点评结果不完整，请重试");
          attempt.score = response;
        } else {
          if (!response.question) throw new Error("未收到店主追问，请重试");
          messages.push({ role: "owner", text: response.question, source: response.source });
        }
        attempt.messages = messages;
        attempt.draft = "";
        busy = false;
        save();
        render();
        if (scoring) {
          const result = find(".coach-result");
          result.focus({ preventScroll: true });
          result.scrollIntoView?.({ block: "nearest" });
        } else {
          find("textarea").focus({ preventScroll: true });
        }
      } catch (error) {
        if (!current(attempt)) return;
        if (busy) waiting("");
        toast(error.message || "本轮未提交，请重试");
      }
    }

    root.addEventListener("click", async event => {
      const button = event.target.closest("[data-coach]");
      if (!button || busy) return;
      const action = button.dataset.coach;
      const attempt = state.attempt;
      if (action === "again") {
        state.previous = attempt;
        state.attempt = newAttempt(facts, lesson);
        save();
        render();
        find("textarea").focus();
      } else if (action === "demo") {
        waiting("演示中…");
        try {
          const done = await ctx.demo();
          if (current(attempt) && done) {
            attempt.demoDone = true;
            save();
            button.textContent = "已完成演示 · 再演示一次";
          }
        } catch (error) {
          if (current(attempt)) toast(error.message || "暂时无法演示");
        } finally {
          if (current(attempt)) waiting("");
        }
      } else {
        submit(action === "finish");
      }
    });
    render();
  };

  window.coachMarkdown = function coachMarkdown(state) {
    if (!state?.attempt) return "";
    const lines = [];
    for (const [name, attempt] of [["本次练习", state.attempt], ["上次练习", state.previous]]) {
      if (!attempt) continue;
      const score = attempt.score;
      lines.push(`### ${name}`, "", attempt.context, "", "**学员任务**", "", attempt.task, "",
        `**店主预设追问**　${attempt.customerQuestion}`, "", "**主管观察要点**",
        ...attempt.rubric.map(point => "- " + point), "", "**演练记录**", "",
        attempt.demoDone ? "已完成模拟操作" : "未完成模拟操作", "");
      for (const message of attempt.messages) {
        const origin=message.role==="owner"?"（"+sourceLabel(message.source)+"）":"";
        lines.push(`**${speaker(message)}**${origin}　${message.text}`, "");
      }
      if (!score) {
        lines.push("尚未提交点评。", "");
        continue;
      }
      lines.push(`**主管点评**　${score.pass_count} / ${score.total_checkpoints} 项达标 · ${sourceLabel(score.source)}`, "", score.overall_verdict, "");
      for (const cp of score.checkpoints) {
        lines.push(`- **${assessment(cp)} · ${labels[cp.status]}**　${cp.evaluation}`,
          "  - 依据　" + (cp.observed_evidence || "未找到相关表述"), "  - 建议　" + cp.coach_suggestion);
      }
      lines.push("");
    }
    return lines.join("\n");
  };
})();
