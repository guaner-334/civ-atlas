/**
 * 世界概览的"我的干预"页。照大纲推演硬改过的世界分两组:上面「照大纲」(照大纲推演时硬改的,一条情节一行,标「硬改」,
 * 不能单独撤销;右边「大纲第 N 条 ›」回到大纲页),下面「我下的」。没有硬改的就一组,不加组头。
 * 所有干预按下达先后列出 —— "2940 年起 · 大昌:保护 · 撤销"(一次性的灭国、去世、改倾向、天灾……年份不写"起");
 * 后面接着地形大事(按添加的先后)—— "1600 年 · 海水漫进来:揽霞城一带,10 座城沉没 · 撤销"。
 * 新历史里没生效的干预写明原因(国家没出现、那一年它还没立国……,见 chronicle.ts 的 interventionOutcome)。
 * 保住王室(开关、即位带的勾)生效了的,后面补挡下了几回(keepInfo.ts 的 keepResult)。
 * 点正文 = 收起概览、时间轴跳到那一年、选中那个国家 / 州(地形大事:和在编年史里点那一条一样);
 * "撤销" = 删掉这一条(App 在后台重推历史,推完提示"已撤销")。
 * 干预、地形大事都没有时:一句提示,说明从哪里下干预。
 */
import { Fragment } from 'react';
import type { Civ } from '../gen/civ/types';
import type { World } from '../gen/world';
import { interventionOutcome } from '../gen/civ/story/chronicle';
import { fullChronicle } from '../gen/civ/story/religionText';
import { polityAlive, polityName, populationAt } from '../gen/readers/openQuery';
import {
  YEAR_TICKS,
  cleanIntervention,
  cleanPlay,
  commandAt,
  commandYear,
  keyCells,
  playAt,
  playFromOf,
  playInterventions,
  regionOfKey,
  resolveKey,
  resolvePersonKey,
  ticksAt,
  type Intervention,
  type PlayState,
  type Upheaval,
  type WorldEdits,
} from '../gen/edits';
import { branchList, interventionFate } from '../gen/stepwise';
import { interventionRows, regionName } from './outlineInfo';
import { interventionText, nameAt, polityIdOf } from './Interventions';
import { onceOnly } from './newIvInfo';
import { keepResult } from './keepInfo';
import { removeIntervention, removeUpheaval, useEdits, useMonthNames, useMonths } from './editsStore';
import { pickChronicleEntry, setCivTime, setSelection, type MapSelection } from './civView';
import { closeOverview, setOverviewTab } from './overviewStore';
import { setOutlineFilter } from './outlineStore';
import { upheavalName } from './upheavalStore';
import { branchLabel, branchRef, ownCommands } from './StepBranches';
import { removePending, usePending, type Pending } from './pendingStore';
import { nextAt, openStepDialog, useStepwise } from './stepwiseStore';
import { momentAt, momentFull, momentTail } from './stepTime';
import { useNarrow } from './device';
import { eraText, yearFull, yearShortAt } from '../gen/era';
import './outline.css';

/**
 * editsStore 里的干预(可能夹着认不出的)→ 每一条在这份历史的 Civ.interventions 里是第几条
 * (−1 = 认不出 / 对不上:这份历史还不是按现在的列表推出来的,比如正在重推)
 */
function civIndexes(civ: Civ, list: readonly unknown[]): number[] {
  const done = civ.interventions ?? [];
  let c = 0;
  return list.map((x) => {
    const v = cleanIntervention(x);
    if (!v) return -1;
    if (c < done.length && JSON.stringify(done[c]) === JSON.stringify(v)) return c++;
    return -1;
  });
}

/** 这条干预在这份历史里没生效的原因(生效了 = null) */
function whyNot(civ: Civ, v: Intervention, i: number): string | null {
  const r = interventionOutcome(civ, i);
  if (r.annal >= 0) return r.ok ? null : (r.why ?? '没有生效');
  if (!('a' in v) || !v.a) return '没有推演到这一条';
  const id = polityIdOf(civ, v.a);
  if (id < 0) return '新历史里没有这个国家';
  const p = civ.polities[id];
  if (p.founded > v.from) return `${polityName(p, p.founded)}第 ${Math.floor(p.founded)} 年才立国`;
  return polityAlive(p, v.from) ? '没有生效' : '那一年它还不在';
}

/** 点一条跳去看的东西:立国 = 立出来的国家(没立成 = 那一州);划州 = 那一州;其余 = 下令的国家 */
function targetOf(civ: Civ, v: Intervention, i: number): MapSelection | null {
  if (v.kind === 'found') {
    const e = i >= 0 ? civ.annals.find((x) => x.kind === 'intervene' && x.war === i) : undefined;
    if (e && e.a >= 0) return { kind: 'polity', id: e.a };
  }
  if (v.kind === 'found' || v.kind === 'cede') {
    const r = regionOfKey(v.region, keyCells(civ.regions));
    return r >= 0 && r < civ.regions.count ? { kind: 'region', id: r } : null;
  }
  // 天灾:起疫的城、地震水旱那一处、饥荒的国家(选的几州:第一州)
  if (v.kind === 'disaster' && !v.a) {
    const e = i >= 0 ? civ.annals.find((x) => x.kind === 'intervene' && x.war === i) : undefined;
    if (e && e.settlement >= 0 && v.type === 'plague') return { kind: 'settlement', id: e.settlement };
    const r = e && e.region >= 0 ? e.region : regionOfKey(v.region ?? v.regions?.[0] ?? '', keyCells(civ.regions));
    return r >= 0 && r < civ.regions.count ? { kind: 'region', id: r } : null;
  }
  // 大迁徙:迁来立的国(没立成 = 目的地那州 / 出发的州);不许迁:这一族的发源州
  if (v.kind === 'trek' || v.kind === 'stay') {
    const M = v.kind === 'trek' && i >= 0 ? civ.migrations?.find((x) => x.iv === i) : undefined;
    if (M?.polity !== undefined) return { kind: 'polity', id: M.polity };
    const k = resolveKey(civ, v.folk);
    const home = k && k.kind === 'culture' ? (civ.cultures[k.id]?.hearth ?? -1) : -1;
    const r = M ? M.route[M.route.length - 1] : v.kind === 'trek' ? regionOfKey(v.to ?? v.region ?? '', keyCells(civ.regions)) : home;
    const at = r >= 0 ? r : home;
    return at >= 0 && at < civ.regions.count ? { kind: 'region', id: at } : null;
  }
  if (!('a' in v) || !v.a) return null;
  // 让人物去世、改君主倾向、让他掌权、为他联姻:那个人(新历史里没有他 = 他的国家)
  if (v.kind === 'death' || v.kind === 'temper' || v.kind === 'regent' || v.kind === 'marry') {
    // 让作者的人物掌权:那国里的他(推演里掌了权才有)
    const x = v.kind === 'regent' && v.char !== undefined ? (civ.people?.findIndex((p) => p.author === v.char && p.polity === polityIdOf(civ, v.a)) ?? -1) : resolvePersonKey(civ, v.person ?? '');
    if (x >= 0) return { kind: 'person', id: x };
  }
  const id = polityIdOf(civ, v.a);
  return id >= 0 ? { kind: 'polity', id } : null;
}

/** 点到折线(只有一个点 = 到那个点)的距离,x 绕一圈 */
function lineDist(pts: readonly number[], px: number, py: number, W: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const ax = pts[i];
    const ay = pts[i + 1];
    const bx = i + 2 < pts.length ? pts[i + 2] : ax;
    const by = i + 2 < pts.length ? pts[i + 3] : ay;
    for (const dx of [-W, 0, W]) {
      const qx = px + dx;
      const vx = bx - ax;
      const vy = by - ay;
      const L = vx * vx + vy * vy;
      const t = L ? Math.max(0, Math.min(1, ((qx - ax) * vx + (py - ay) * vy) / L)) : 0;
      best = Math.min(best, Math.hypot(qx - ax - t * vx, py - ay - t * vy));
    }
  }
  return best;
}

/**
 * 一件地形大事的一句话:"海水漫进来:揽霞城一带,10 座城沉没" / "地震抬升:库那汗国和萨尔斯坦帝国之间"。
 * 哪一带 = 笔下那一年还在的最大的城(笔下没有城 = 离第一笔最近的城);连起了两块陆地 = 两边的国家。
 * 后果按这份历史(Civ.upheavals 里合进这一件的那一条:沉没 / 被毁的城、连起的陆地;同一年的几件合成了一条的,每座城、连起的两边算给笔离它最近的那一件)
 */
export function upheavalText(civ: Civ | null, world: World | null, ups: readonly Upheaval[], i: number): { text: string; k: number } {
  const u = ups[i];
  const name = upheavalName(u);
  const k = civ?.upheavals?.findIndex((f) => f.items.includes(i)) ?? -1;
  if (!civ || !world || k < 0) return { text: name, k };
  const F = civ.upheavals![k];
  const y = F.year;
  const t = y - 1 / 256;
  const { x, y: my } = world.mesh;
  const W = world.width;
  // 同一年的几件合成了一条:后果算给笔离它最近的那一件
  const near = (v: Upheaval, s: number) => Math.min(...v.ops.map((o) => lineDist(o.pts, x[s], my[s], W) / o.r));
  const mine = (...cells: number[]) => {
    if (F.items.length < 2) return true;
    const score = (v: Upheaval | undefined) => (v ? cells.reduce((a, c) => a + near(v, c), 0) : Infinity);
    let best = F.items[0];
    for (const j of F.items) if (score(ups[j]) < score(ups[best])) best = j;
    return best === i;
  };
  let where = '';
  const onlyRaise = u.ops.every((o) => o.kind === 'raise');
  const seats = F.joined?.map((r) => civ.regions.seat[r]).filter((c) => c !== undefined) ?? [];
  if (onlyRaise && F.joined && F.joinedBy && mine(...seats)) {
    const side = (j: number) => {
      const p = F.joinedBy![j];
      return p >= 0 && civ.polities[p] ? polityName(civ.polities[p], t) : (civ.regions.name?.[F.joined![j]] ?? '荒野');
    };
    where = `${side(0)}和${side(1)}之间`;
  } else {
    const alive = civ.settlements.filter((s) => s.founded < y && (s.ended === undefined || s.ended >= y));
    const under = alive.filter((s) => u.ops.some((o) => lineDist(o.pts, x[s.cell], my[s.cell], W) < o.r));
    under.sort((a, b) => populationAt(b, t) - populationAt(a, t) || a.id - b.id);
    let city = under[0];
    if (!city) {
      const [px, py] = u.ops[0].pts;
      let bd = Infinity;
      for (const s of alive) {
        const d = lineDist([px, py], x[s.cell], my[s.cell], W);
        if (d < bd) [bd, city] = [d, s];
      }
    }
    if (city) where = `${city.name}一带`;
  }
  const sunk = civ.annals.filter((e) => e.kind === 'sunk' && e.war === k && mine(civ.settlements[e.settlement].cell));
  const drowned = sunk.filter((e) => e.b === 1).length;
  const burnt = sunk.length - drowned;
  const what = [drowned ? `${drowned} 座城沉没` : '', burnt ? `${burnt} 座城被毁` : ''].filter(Boolean).join('、');
  return { text: `${name}：${where || '荒野'}${what ? `，${what}` : ''}`, k };
}

/** 「我的干预」页签数字和概览顶栏计数(逐年推演时含当前支线命令和下一步生效,不算别的支线) */
export function overviewInterventionCount(edits: Pick<WorldEdits, 'interventions' | 'upheavals' | 'play'>, pending: readonly Pending[] = []): number {
  const base = interventionRows(edits.interventions) + (edits.upheavals?.length ?? 0);
  const play = cleanPlay(edits.play);
  if (!play) return base;
  return base + play.commands.length + pending.filter((x) => x.kind === 'iv').length;
}

function outlineHardRows(edits: WorldEdits, list: readonly unknown[]) {
  const plotIds = edits.outline?.plots.map((p) => p.id) ?? [];
  const hard = new Map<number, number[]>();
  list.forEach((raw, i) => {
    const v = cleanIntervention(raw);
    if (v?.plot === undefined) return;
    hard.set(v.plot, [...(hard.get(v.plot) ?? []), i]);
  });
  const rows = [...hard.entries()].sort((a, b) => (plotIds.indexOf(a[0]) + 1 || 1e9) - (plotIds.indexOf(b[0]) + 1 || 1e9));
  return { plotIds, rows };
}

function hardFixText(civ: Civ, list: readonly unknown[], ix: number[], ci: number[], same: boolean): string {
  const vs = ix.map((i) => cleanIntervention(list[i])!);
  const cedes = vs.flatMap((v) => (v.kind === 'cede' ? [v] : []));
  if (vs.length > 1 && cedes.length === vs.length && cedes.every((v) => v.a === cedes[0].a)) {
    const names = cedes.slice(0, 3).map((v) => regionName(civ, v.region));
    const to = resolveKey(civ, cedes[0].a);
    const B = to?.kind === 'polity' ? nameAt(civ.polities[to.id], cedes[0].from) : '那国';
    return `${names.join('、')}${vs.length > 3 ? ' 等' : ''} ${vs.length} 州划归${B}`;
  }
  return vs.map((v, k) => interventionText(civ, v, same ? ci[ix[k]] : -1)).join('；');
}

function StepwiseInterventions({ civ, world, busy, edits, play }: { civ: Civ | null; world: World | null; busy: boolean; edits: WorldEdits; play: PlayState }) {
  const era = edits.era;
  const months = useMonths();
  const monthNames = useMonthNames();
  const narrow = useNarrow();
  const step = useStepwise();
  const queued = usePending().filter((x): x is Pending & { kind: 'iv' } => x.kind === 'iv');
  const list = edits.interventions;
  const ups = edits.upheavals ?? [];
  const cmds = play.commands;
  const branches = branchList(edits);
  const multi = branches.length > 1;
  const curBranch = branches.find((b) => b.current);

  const hasPre = list.length > 0 || ups.length > 0;
  const hasCmds = cmds.length > 0;
  const hasPending = queued.length > 0;
  if (!hasPre && !hasCmds && !hasPending)
    return (
      <div className="ov-empty ov-iv-empty" data-empty="interventions">
        {multi ? '这一支' : ''}还没有干预。点地图上的国家，选「干预历史」，点「接着演绎」后在下一步生效。
      </div>
    );
  if (!civ) return <div className="ov-empty">正在生成世界</div>;

  const allList = playInterventions(list, play);
  const ciAll = civIndexes(civ, allList);
  const ciPre = ciAll.slice(0, list.length);
  const ciCmd = ciAll.slice(list.length);
  const same = ciAll.filter((c) => c >= 0).length === (civ.interventions?.length ?? 0) && ciAll.every((c, i) => c >= 0 || !cleanIntervention(allList[i]));
  const stale = busy || !same || !!step.switching;
  const rewindOff = !!step.busy || !!step.switching;
  const playNow = playAt(play) / YEAR_TICKS;
  const stepNextAt = step.on ? nextAt(step) : playNow;
  const playFrom = playFromOf(edits);
  const yearLabel = (at: number, v: Intervention): string => {
    const tail = momentTail(at, months, monthNames, false);
    return `${yearShortAt(at, era)}${tail}${onceOnly(v) ? '' : '起'}`;
  };
  const hasMo =
    (hasPending && !!momentTail(stepNextAt, months, monthNames, false)) ||
    cmds.some((v) => !!momentTail(commandYear(v), months, monthNames, false)) ||
    list.some((raw) => {
      const v = cleanIntervention(raw);
      return !!v && !!momentTail(commandYear(v), months, monthNames, false);
    });

  const { plotIds, rows: hardRows } = outlineHardRows(edits, list);
  const forkTicks = curBranch?.forkAt !== undefined ? ticksAt(curBranch.forkAt, curBranch.forkTick ?? 0) : -1;
  const own = curBranch ? ownCommands(curBranch) : [];
  const firstOwn = multi && curBranch?.forkAt !== undefined && own.length > 0 ? cmds.findIndex((v) => commandAt(v) >= forkTicks) : -1;
  const forkIdx = firstOwn > 0 ? firstOwn : -1;

  return (
    <div className={`ov-ivs step${hasMo ? ' mo' : ''}`}>
      {hasPre && (
        <div className="ov-iv-grp" data-testid="iv-pre">
          <div className="ov-iv-head">
            <b>开始前</b>
            <small>{playFrom > 0 ? `从${yearFull(playFrom, era)}` : ''}开始逐年推演前已有的干预，各支共用；还没演到的到那一年再触发</small>
          </div>
          {hardRows.map(([id, ix]) => {
            const v = cleanIntervention(list[ix[0]])!;
            const no = plotIds.indexOf(id) + 1;
            const from = Math.min(...ix.map((i) => cleanIntervention(list[i])!.from));
            const later = stale ? from >= playNow : ix.every((i) => ciPre[i] >= 0 && interventionFate(civ, ciPre[i]).state === 'later');
            const target = !later && same ? targetOf(civ, v, ciPre[ix[0]]) : null;
            const body = (
              <>
                {eraText(hardFixText(civ, list, ix, ciPre, same), era)}
                <span className="ol-st forced ov-iv-tag">硬改</span>
                {later && <span className="ol-st todo ov-iv-tag">还没演到</span>}
              </>
            );
            return (
              <div key={`p${id}`} className={`ov-iv hard${later ? ' off' : ''}`} data-plot={id}>
                <span className="ov-iv-year">{yearShortAt(from, era)}</span>
                {later ? (
                  <span className="ov-iv-text">{body}</span>
                ) : (
                  <button
                    className="ov-iv-text"
                    onClick={() => {
                      closeOverview();
                      setCivTime({ year: Math.min(civ.endYear, from), playing: false, scrubbing: false, story: false });
                      if (target) setSelection(target);
                    }}
                    title="时间轴跳到这一年,在地图上选中它"
                  >
                    {body}
                  </button>
                )}
                {no > 0 && (
                  <button
                    className="ov-link"
                    data-act="iv-plot"
                    onClick={() => {
                      setOutlineFilter('all');
                      setOverviewTab('outline');
                    }}
                  >
                    大纲第 {no} 条 ›
                  </button>
                )}
              </div>
            );
          })}
          {list.map((raw, i) => {
            const v = cleanIntervention(raw);
            if (v?.plot !== undefined) return null;
            if (!v)
              return (
                <div key={`pre${i}`} className="ov-iv off">
                  <span className="ov-iv-year">—</span>
                  <span className="ov-iv-text">认不出的干预(推演时不管它)</span>
                </div>
              );
            const idx = same ? ciPre[i] : -1;
            const fate = !stale && idx >= 0 ? interventionFate(civ, idx) : null;
            const later = fate ? fate.state === 'later' : commandAt(v) >= playAt(play);
            const why = fate?.state === 'void' ? fate.why : null;
            const target = !later && same ? targetOf(civ, v, idx) : null;
            const at = commandYear(v);
            return (
              <div key={`pre${i}`} className={`ov-iv${later || why ? ' off' : ''}`}>
                <span className="ov-iv-year">{yearLabel(at, v)}</span>
                {later ? (
                  <span className="ov-iv-text">
                    {eraText(interventionText(civ, v, idx), era)}
                    <span className="ol-st todo ov-iv-tag">还没演到</span>
                  </span>
                ) : (
                  <button
                    className="ov-iv-text"
                    onClick={() => {
                      closeOverview();
                      setCivTime({ year: Math.min(civ.endYear, at), playing: false, scrubbing: false, story: false });
                      if (target) setSelection(target);
                    }}
                    title="时间轴跳到这一年,在地图上选中它"
                  >
                    {eraText(interventionText(civ, v, idx), era)}
                    {!why && !stale && keepResult(civ, v, idx, era)}
                    {why && <em>未生效:{eraText(why, era)}</em>}
                  </button>
                )}
              </div>
            );
          })}
          {ups.map((u, i) => {
            const later = u.year > civ.endYear;
            const { text, k } = upheavalText(stale || later ? null : civ, world, ups, i);
            return (
              <div key={`u${i}`} className={`ov-iv up${later ? ' off' : ''}`}>
                <span className="ov-iv-year">{yearShortAt(u.year, era)}</span>
                {later ? (
                  <span className="ov-iv-text">
                    {text}
                    <span className="ol-st todo ov-iv-tag">还没演到</span>
                  </span>
                ) : (
                  <button
                    className="ov-iv-text"
                    onClick={() => {
                      closeOverview();
                      const e = k >= 0 ? fullChronicle(civ).find((x) => x.kind === 'upheaval' && civ.annals[x.id]?.a === k) : undefined;
                      if (e) pickChronicleEntry(e);
                      else setCivTime({ year: Math.min(civ.endYear, u.year), playing: false, scrubbing: false, story: false });
                    }}
                    title="时间轴跳到这一年,在地图上标出那一带"
                  >
                    {text}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasCmds && (
        <div className="ov-iv-grp" data-testid="iv-step">
          <div className={`ov-iv-head${hasPre ? ' next' : ''}`}>
            <b>{multi && curBranch ? `逐年推演（${branchLabel(curBranch)}）` : '逐年推演'}</b>
            <small>{narrow ? '这一支生效中的命令；过去的不能单独撤销，要改可从那一年重演' : '这一支生效中的命令；过去的不能单独撤销，要改可从那一年重演（原支留着）'}</small>
          </div>
          {cmds.map((v, i) => {
            const idx = same ? ciCmd[i] : -1;
            const fate = !stale && idx >= 0 ? interventionFate(civ, idx) : null;
            const later = fate?.state === 'later';
            const why = fate?.state === 'void' ? fate.why : null;
            const target = !later && same ? targetOf(civ, v, idx) : null;
            const at = commandYear(v);
            return (
              <Fragment key={`cmd${i}`}>
                {i === forkIdx && curBranch && curBranch.forkAt !== undefined && (
                  <div className="ov-iv-fork" data-testid="iv-fork">
                    <i className="ov-iv-dot" aria-hidden="true" />
                    <span>
                      {momentAt(curBranch.forkAt + (curBranch.forkTick ?? 0) / YEAR_TICKS, months, era, monthNames, false)}分出{branchRef(curBranch)}，以下 {own.length} 条为
                      {narrow ? '本支' : '这一支'}新增
                    </span>
                  </div>
                )}
                <div className={`ov-iv${later || why ? ' off' : ''}`}>
                  <span className="ov-iv-year">{yearLabel(at, v)}</span>
                  {later ? (
                    <span className="ov-iv-text">
                      {eraText(interventionText(civ, v, idx), era)}
                      <span className="ol-st todo ov-iv-tag">还没演到</span>
                    </span>
                  ) : (
                    <button
                      className="ov-iv-text"
                      onClick={() => {
                        closeOverview();
                        setCivTime({ year: Math.min(civ.endYear, at), playing: false, scrubbing: false, story: false });
                        if (target) setSelection(target);
                      }}
                      title="时间轴跳到这一年,在地图上选中它"
                    >
                      {eraText(interventionText(civ, v, idx), era)}
                      {!why && !stale && keepResult(civ, v, idx, era)}
                      {why && <em>未生效:{eraText(why, era)}</em>}
                    </button>
                  )}
                  {/* 逐年推演过去的命令不能单删,只能从那一年重演 */}
                  <button
                    className="ov-link ov-undo"
                    data-act="iv-rewind"
                    disabled={rewindOff}
                    onClick={() => {
                      closeOverview();
                      openStepDialog({ kind: 'rewind', year: at });
                    }}
                    title="从这一年重新演绎（原支留着，另开一支）"
                  >
                    {narrow ? '从这年重演' : '从这一年重演'}
                  </button>
                </div>
              </Fragment>
            );
          })}
        </div>
      )}

      {hasPending && (
        <div className="ov-iv-grp" data-testid="iv-pending">
          <div className={`ov-iv-head${hasPre || hasCmds ? ' next' : ''}`}>
            <b>下一步生效</b>
            <small>点「接着演绎」后在{momentFull(stepNextAt, months, era, monthNames, false)}生效；还没算进历史，可以直接移出</small>
          </div>
          {queued.map((x) => {
            const target = targetOf(civ, x.v, -1);
            return (
              <div key={`q${x.id}`} className="ov-iv">
                <span className="ov-iv-year">{yearLabel(stepNextAt, x.v)}</span>
                <button
                  className="ov-iv-text"
                  onClick={() => {
                    closeOverview();
                    setCivTime({ year: step.on ? step.now : playNow, playing: false, scrubbing: false, story: false });
                    if (target) setSelection(target);
                  }}
                  title="回到当前年份,在地图上选中它"
                >
                  {eraText(x.text || interventionText(civ, x.v, -1), era)}
                  <span className="ol-st run ov-iv-tag">下一步生效</span>
                </button>
                <button className="ov-link ov-undo" data-act="iv-unqueue" onClick={() => removePending(x.id)} title="从下一步生效的单子里移出">
                  移出
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function InterventionsPage({ civ, world, busy }: { civ: Civ | null; world: World | null; busy: boolean }) {
  const edits = useEdits();
  const play = cleanPlay(edits.play);
  if (play) return <StepwiseInterventions civ={civ} world={world} busy={busy} edits={edits} play={play} />;
  const era = edits.era;
  const list = edits.interventions;
  const ups = edits.upheavals ?? [];
  const upRows = ups.map((u, i) => {
    const { text, k } = upheavalText(busy ? null : civ, world, ups, i);
    return (
      <div key={`u${i}`} className="ov-iv up">
        <span className="ov-iv-year">{yearShortAt(u.year, era)}</span>
        <button
          className="ov-iv-text"
          onClick={() => {
            closeOverview();
            // 和在编年史里点那一条一样:跳到那一年、地图上闪出那一带
            const e = civ && k >= 0 ? fullChronicle(civ).find((x) => x.kind === 'upheaval' && civ.annals[x.id]?.a === k) : undefined;
            if (e) pickChronicleEntry(e);
            else setCivTime({ year: u.year, playing: false, scrubbing: false, story: false });
          }}
          title="时间轴跳到这一年,在地图上标出那一带"
        >
          {text}
        </button>
        <button className="ov-link ov-undo" data-act="up-undo" onClick={() => removeUpheaval(i)} title="撤销这件地形大事(从那一年起重新推演)">
          撤销
        </button>
      </div>
    );
  });
  if (!list.length && !ups.length)
    return (
      <div className="ov-empty ov-iv-empty" data-empty="interventions">
        还没有干预。点击地图上的国家,选择「干预历史」。
      </div>
    );
  if (!civ) return <div className="ov-empty">正在生成世界</div>;
  if (!list.length) return <div className="ov-ivs">{upRows}</div>;
  // 这份历史是按现在的列表推出来的(认不出的除外),才能按下标核对哪条生效了
  const ci = civIndexes(civ, list);
  const same = ci.filter((c) => c >= 0).length === (civ.interventions?.length ?? 0) && ci.every((c, i) => c >= 0 || !cleanIntervention(list[i]));
  // 照大纲硬改出来的:按情节分成一行一行(情节在大纲里的先后)
  const { plotIds, rows: hardRows } = outlineHardRows(edits, list);
  const hardText = (ix: number[]): string => hardFixText(civ, list, ix, ci, same);
  const groups = hardRows.length > 0;
  return (
    <div className="ov-ivs">
      {groups && (
        <div className="ov-iv-grp" data-testid="iv-outline">
          <div className="ov-iv-head">
            <b>照大纲</b>
            <small>照大纲推演时硬改的；要改，改大纲里那一条，再照大纲推演</small>
          </div>
          {hardRows.map(([id, ix]) => {
            const v = cleanIntervention(list[ix[0]])!;
            const target = same ? targetOf(civ, v, ci[ix[0]]) : null;
            const no = plotIds.indexOf(id) + 1;
            const from = Math.min(...ix.map((i) => cleanIntervention(list[i])!.from));
            return (
              <div key={`p${id}`} className="ov-iv hard" data-plot={id}>
                <span className="ov-iv-year">{yearShortAt(from, era)}</span>
                <button
                  className="ov-iv-text"
                  onClick={() => {
                    closeOverview();
                    setCivTime({ year: from, playing: false, scrubbing: false, story: false });
                    if (target) setSelection(target);
                  }}
                  title="时间轴跳到这一年,在地图上选中它"
                >
                  {eraText(hardText(ix), era)}
                  <span className="ol-st forced ov-iv-tag">硬改</span>
                </button>
                {no > 0 && (
                  <button
                    className="ov-link"
                    data-act="iv-plot"
                    onClick={() => {
                      setOutlineFilter('all');
                      setOverviewTab('outline');
                    }}
                  >
                    大纲第 {no} 条 ›
                  </button>
                )}
              </div>
            );
          })}
          {list.some((raw) => cleanIntervention(raw)?.plot === undefined) && (
            <div className="ov-iv-head">
              <b>我下的</b>
            </div>
          )}
        </div>
      )}
      {list.map((raw, i) => {
        const v = cleanIntervention(raw);
        if (v?.plot !== undefined) return null;
        const undo = (
          <button className="ov-link ov-undo" data-act="iv-undo" onClick={() => removeIntervention(i)} title="撤销这条干预(之后的历史重新推演)">
            撤销
          </button>
        );
        if (!v)
          return (
            <div key={i} className="ov-iv off">
              <span className="ov-iv-year">—</span>
              <span className="ov-iv-text">认不出的干预(推演时不管它)</span>
              {undo}
            </div>
          );
        const idx = same ? ci[i] : -1;
        const why = busy || !same ? null : whyNot(civ, v, idx);
        const target = same ? targetOf(civ, v, idx) : null;
        return (
          <div key={i} className={`ov-iv${why ? ' off' : ''}`}>
            <span className="ov-iv-year">
              {yearShortAt(v.from, era)}
              {onceOnly(v) ? '' : '起'}
            </span>
            <button
              className="ov-iv-text"
              onClick={() => {
                closeOverview();
                setCivTime({ year: v.from, playing: false, scrubbing: false, story: false });
                if (target) setSelection(target);
              }}
              title="时间轴跳到这一年,在地图上选中它"
            >
              {eraText(interventionText(civ, v, idx), era)}
              {!why && !busy && same && keepResult(civ, v, idx, era)}
              {why && <em>未生效:{eraText(why, era)}</em>}
            </button>
            {undo}
          </div>
        );
      })}
      {upRows}
    </div>
  );
}
