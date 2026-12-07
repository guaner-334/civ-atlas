/**
 * 逐年推演时概览「我的干预」页与计数(src/ui/WorldOverviewInterventions.tsx、WorldOverview.tsx):
 * - 单支下过 6 条命令:列表 6 行,页签和顶栏数字都是 6,没有分叉分界线
 * - 多支、分出前后都有命令:在分叉处插一行轻分界线,标明「以下 N 条为这一支新增」;不算别的支线的命令
 * - 开始前已有干预 + 逐年推演命令:分「开始前」「逐年推演」两组,还没演到的淡显并标「还没演到」、行尾无重演
 * - 待推演单子有下一步生效的干预:底部多「下一步生效」组,数字加上它,移出后回到原来的数
 * - 正在算下一步或切支线时行尾「从这一年重演」禁用
 * - 一条都没有时的空状态文案(区分单支与多支)
 * - 不在逐年推演时「我的干预」与普通模式一致(列表、数字、空状态,不计入待推演单子)
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PARAMS, type World } from '../src/gen/world';
import { playCiv } from '../src/gen/civ/play';
import { generateCiv, type Civ } from '../src/gen/civ';
import { EMPTY_EDITS, YEAR_TICKS, polityKey, type Intervention, type PlayState, type WorldEdits } from '../src/gen/edits';
import { forkBranch, rewindBranch } from '../src/gen/stepwise';
import { WorldOverview } from '../src/ui/WorldOverview';
import { InterventionsPage, overviewInterventionCount } from '../src/ui/WorldOverviewInterventions';
import { clearEdits, setEdits } from '../src/ui/editsStore';
import { clearPending, getPending, queueIntervention, removePending } from '../src/ui/pendingStore';
import { closeOverview, openOverview } from '../src/ui/overviewStore';
import { _resetStepwise, branchSwitching, enterStepwise, stepSent } from '../src/ui/stepwiseStore';
import { RUN_CELLS, worldOf } from './lib/stepwiseRun';

// 在 Node 里用 renderToStaticMarkup 渲染带 useSyncExternalStore 的组件
vi.mock('react', async (orig) => {
  const R = await orig<typeof import('react')>();
  const useSyncExternalStore: typeof R.useSyncExternalStore = (sub, get, server) => R.useSyncExternalStore(sub, get, server ?? get);
  return { ...R, default: { ...R, useSyncExternalStore }, useSyncExternalStore };
});

let cachedWorld: World | null = null;
let cachedBase: Civ | null = null;
const world = () => (cachedWorld ??= worldOf(7, RUN_CELLS));
const baseCiv = () => (cachedBase ??= generateCiv(world(), { endYear: 1000 }));

/** 取第 year 年还在的国家稳定键(避开重样) */
function aliveKeys(civ: Civ, year: number, count: number): string[] {
  const out: string[] = [];
  for (const p of civ.polities) {
    if (p.founded <= year && (p.ended === undefined || p.ended > year)) {
      out.push(polityKey(civ, p.id));
      if (out.length >= count) break;
    }
  }
  return out;
}

/** 渲染打开在「我的干预」页的整个 WorldOverview */
function renderOverview(civ: Civ | null): string {
  openOverview('interventions');
  return renderToStaticMarkup(
    createElement(WorldOverview, {
      data: { world: world(), raster: null as never },
      baseWorld: world(),
      civ,
      params: { ...DEFAULT_PARAMS, seed: 7 },
      generating: false,
      resimBusy: false,
      replay: { on: false, ready: false },
      onReplay: () => {},
      onDraftFrom: () => {},
    }),
  );
}

/** 统计列表里 .ov-iv 行数 */
function countIvRows(html: string): number {
  return (html.match(/class="ov-iv(?:\s|")/g) ?? []).length;
}

afterEach(() => {
  clearPending();
  clearEdits();
  closeOverview();
  _resetStepwise();
});

describe('逐年推演时「我的干预」', () => {
  it('单支 6 条命令:列表 6 行,页签和顶栏都是 6,无分叉线,含下一步生效时为 7、移出后回到 6', () => {
    const base = baseCiv();
    const years = [520, 560, 610, 660, 710, 760];
    const commands: Intervention[] = years.map((from, i) => {
      const ks = aliveKeys(base, from, 4);
      const a = ks[i % ks.length];
      return i % 2 === 0 ? { kind: 'protect', a, from } : { kind: 'unity', a, from };
    });
    const play: PlayState = { year: 800, commands };
    const edits: WorldEdits = { ...EMPTY_EDITS, play, playFrom: 500 };
    const civ = playCiv(world(), {}, play);

    setEdits(edits);
    enterStepwise(500, 800);

    expect(overviewInterventionCount(edits, getPending())).toBe(6);
    const html6 = renderOverview(civ);
    expect(html6).toContain('我的干预 6');
    expect(html6).toContain('干预了 6 处');
    expect(countIvRows(html6)).toBe(6);
    expect(html6).toContain('<b>逐年推演</b>');
    expect(html6).not.toContain('data-testid="iv-fork"');
    expect(html6).not.toContain('data-testid="iv-pre"');
    expect(html6).not.toContain('data-testid="iv-pending"');
    expect((html6.match(/data-act="iv-rewind"/g) ?? []).length).toBe(6);
    expect(html6).toContain('从这一年重演');

    // 加 1 条下一步生效:多一组、数字变 7
    const nextTarget = aliveKeys(civ, 799, 1)[0];
    expect(queueIntervention({ kind: 'halt', a: nextTarget, from: 800 }, '测试国:禁止扩张')).toBeNull();
    expect(overviewInterventionCount(edits, getPending())).toBe(7);

    const html7 = renderOverview(civ);
    expect(html7).toContain('我的干预 7');
    expect(html7).toContain('干预了 7 处');
    expect(countIvRows(html7)).toBe(7);
    expect(html7).toContain('data-testid="iv-pending"');
    expect(html7).toContain('<b>下一步生效</b>');
    expect(html7).toContain('点「接着演绎」后在第 800 年生效');
    expect(html7).toContain('800 年起');
    expect(html7).toContain('class="ol-st run ov-iv-tag">下一步生效</span>');
    expect(html7).toContain('data-act="iv-unqueue"');
    expect(html7).toContain('移出');

    // 移出后回到 6,下一步生效组消失
    removePending(getPending()[0].id);
    expect(overviewInterventionCount(edits, getPending())).toBe(6);
    const htmlBack = renderOverview(civ);
    expect(htmlBack).toContain('我的干预 6');
    expect(htmlBack).toContain('干预了 6 处');
    expect(countIvRows(htmlBack)).toBe(6);
    expect(htmlBack).not.toContain('data-testid="iv-pending"');
  }, 120_000);

  it('多支时分叉分界线位置与「以下 N 条」准确,不算其他支线命令,分出前无命令时不显示分界线', () => {
    const base = baseCiv();
    const k = (y: number, i = 0) => aliveKeys(base, y, i + 1)[i];
    const preFork: Intervention[] = [
      { kind: 'protect', a: k(520), from: 520 },
      { kind: 'unity', a: k(560), from: 560 },
      { kind: 'halt', a: k(610), from: 610 },
    ];
    const postFork: Intervention[] = [
      { kind: 'protect', a: k(680), from: 680 },
      { kind: 'unity', a: k(720), from: 720 },
    ];
    // 第 1 支走到 780(有 4 条),在 680 年分出新支「南线」,再下 2 条并走到 760
    const b1Edits: WorldEdits = {
      ...EMPTY_EDITS,
      play: { year: 780, commands: [...preFork, { kind: 'halt', a: k(700), from: 700 }] },
      playFrom: 500,
    };
    const rw = rewindBranch(b1Edits, 680, '南线')!;
    const multiEdits: WorldEdits = {
      ...rw.edits,
      play: { year: 760, commands: [...preFork, ...postFork] },
    };
    const civ = playCiv(world(), {}, multiEdits.play!);

    setEdits(multiEdits);
    enterStepwise(500, 760);

    // 只算当前支线的 5 条,不算第 1 支多出来的 1 条
    expect(overviewInterventionCount(multiEdits, [])).toBe(5);
    const html = renderOverview(civ);
    expect(html).toContain('我的干预 5');
    expect(html).toContain('干预了 5 处');
    expect(countIvRows(html)).toBe(5);
    expect(html).toContain('<b>逐年推演（南线）</b>');
    expect(html).toContain('data-testid="iv-fork"');
    expect(html).toContain('680 年分出「南线」，以下 2 条为这一支新增');

    // 分界线位于第 3 条(610 年起)之后、第 4 条(680 年起)之前
    const posBefore = html.indexOf('610 年起');
    const posFork = html.indexOf('data-testid="iv-fork"');
    const posAfter = html.indexOf('680 年起');
    expect(posBefore).toBeGreaterThan(-1);
    expect(posFork).toBeGreaterThan(posBefore);
    expect(posAfter).toBeGreaterThan(posFork);

    // 多支但分出前没有命令:不显示分界线
    const noPrior: WorldEdits = {
      ...rw.edits,
      play: { year: 760, commands: [...postFork] },
    };
    setEdits(noPrior);
    const htmlNoPrior = renderToStaticMarkup(createElement(InterventionsPage, { civ: playCiv(world(), {}, noPrior.play!), world: world(), busy: false }));
    expect(htmlNoPrior).toContain('<b>逐年推演（南线）</b>');
    expect(htmlNoPrior).not.toContain('data-testid="iv-fork"');

    // 多支但分出后没有新增命令:也不显示分界线
    const noOwn: WorldEdits = {
      ...rw.edits,
      play: { year: 760, commands: [...preFork] },
    };
    setEdits(noOwn);
    const htmlNoOwn = renderToStaticMarkup(createElement(InterventionsPage, { civ: playCiv(world(), {}, noOwn.play!), world: world(), busy: false }));
    expect(htmlNoOwn).toContain('<b>逐年推演（南线）</b>');
    expect(htmlNoOwn).not.toContain('data-testid="iv-fork"');
  }, 120_000);

  it('开始前干预与逐年推演命令共存时分两组,还没演到的淡显并标「还没演到」、不放重演', () => {
    const base = baseCiv();
    const kEarly = aliveKeys(base, 450, 1)[0];
    const kLater = aliveKeys(base, 850, 1)[0];
    const kStep = aliveKeys(base, 650, 1)[0];
    const pre: Intervention[] = [
      { kind: 'protect', a: kEarly, from: 450 },
      { kind: 'unity', a: kLater, from: 850 },
    ];
    const play: PlayState = { year: 700, commands: [{ kind: 'halt', a: kStep, from: 650 }] };
    const edits: WorldEdits = { ...EMPTY_EDITS, interventions: pre, play, playFrom: 600 };
    const civ = playCiv(world(), { interventions: pre }, play);

    setEdits(edits);
    enterStepwise(600, 700);

    expect(overviewInterventionCount(edits, [])).toBe(3);
    const html = renderOverview(civ);
    expect(html).toContain('我的干预 3');
    expect(html).toContain('干预了 3 处');
    expect(countIvRows(html)).toBe(3);
    expect(html).toContain('data-testid="iv-pre"');
    expect(html).toContain('<b>开始前</b>');
    expect(html).toContain('从第 600 年开始逐年推演前已有的干预，各支共用；还没演到的到那一年再触发');
    expect(html).toContain('class="ol-st todo ov-iv-tag">还没演到</span>');
    // 只有逐年推演那 1 条有重演按钮,开始前的 2 条不放重演
    expect((html.match(/data-act="iv-rewind"/g) ?? []).length).toBe(1);
    // 850 年那条还没演到:不用可点按钮
    const laterRow = html.slice(html.indexOf('850 年起'), html.indexOf('data-testid="iv-step"'));
    expect(laterRow).toContain('class="ov-iv-text"');
    expect(laterRow).not.toContain('<button');
  }, 120_000);

  it('正在算下一步或切支线时「从这一年重演」禁用', () => {
    const base = baseCiv();
    const play: PlayState = { year: 700, commands: [{ kind: 'protect', a: aliveKeys(base, 650, 1)[0], from: 650 }] };
    const edits: WorldEdits = { ...EMPTY_EDITS, play, playFrom: 600 };
    const civ = playCiv(world(), {}, play);

    setEdits(edits);
    enterStepwise(600, 700);

    // 正在算下一步
    stepSent(700, { ticks: YEAR_TICKS, years: 1, to: 701, pause: null });
    const htmlBusy = renderToStaticMarkup(createElement(InterventionsPage, { civ, world: world(), busy: false }));
    expect(htmlBusy).toMatch(/data-act="iv-rewind"[^>]*disabled/);

    // 切支线中
    _resetStepwise();
    enterStepwise(600, 700);
    branchSwitching({ from: 1, to: 2 });
    const htmlSw = renderToStaticMarkup(createElement(InterventionsPage, { civ, world: world(), busy: false }));
    expect(htmlSw).toMatch(/data-act="iv-rewind"[^>]*disabled/);
  }, 120_000);

  it('逐年推演空状态区分单支与多支,且使用全角标点', () => {
    const single: WorldEdits = { ...EMPTY_EDITS, play: { year: 600, commands: [] }, playFrom: 500 };
    const civ = playCiv(world(), {}, single.play!);

    setEdits(single);
    enterStepwise(500, 600);
    const htmlSingle = renderOverview(civ);
    expect(htmlSingle).toContain('我的干预 0');
    expect(htmlSingle).toContain('未干预');
    expect(htmlSingle).toContain('还没有干预。点地图上的国家，选「干预历史」，点「接着演绎」后在下一步生效。');
    expect(htmlSingle).not.toContain('这一支还没有干预');

    // 多支且当前支线为空(另一支有命令也不算当前支)
    const withCmd: WorldEdits = {
      ...EMPTY_EDITS,
      play: { year: 650, commands: [{ kind: 'protect', a: aliveKeys(baseCiv(), 620, 1)[0], from: 620 }] },
      playFrom: 500,
    };
    const forked = forkBranch(withCmd, 600, '空支')!;
    const rw = rewindBranch(forked.edits, 600, '空支二')!;
    setEdits(rw.edits);
    enterStepwise(500, 600);
    expect(overviewInterventionCount(rw.edits, [])).toBe(0);
    const htmlMulti = renderOverview(civ);
    expect(htmlMulti).toContain('我的干预 0');
    expect(htmlMulti).toContain('未干预');
    expect(htmlMulti).toContain('这一支还没有干预。点地图上的国家，选「干预历史」，点「接着演绎」后在下一步生效。');
  }, 120_000);

  it('年中命令与年中分叉显示月份,且保住王室对齐 civ.interventions 后补出结果', () => {
    const base = baseCiv();
    const k0 = aliveKeys(base, 550, 1)[0];
    const k1 = aliveKeys(base, 620, 1)[0];
    const half = YEAR_TICKS / 2;
    const pre: Intervention[] = [{ kind: 'protect', a: k0, from: 500 }];
    const cmd1: Intervention = { kind: 'keep', a: k0, from: 550 };
    const cmd2: Intervention = { kind: 'protect', a: k1, from: 620, fromTick: half };
    const b1: WorldEdits = { ...EMPTY_EDITS, months: 12, interventions: pre, play: { year: 650, commands: [cmd1] }, playFrom: 520 };
    const rw = rewindBranch(b1, { year: 620, tick: half }, '夏线')!;
    const edits: WorldEdits = { ...rw.edits, months: 12, play: { year: 650, commands: [cmd1, cmd2] } };
    const civ = playCiv(world(), { interventions: pre }, edits.play!);

    setEdits(edits);
    enterStepwise(520, 650);
    expect(overviewInterventionCount(edits, [])).toBe(3);

    const html = renderToStaticMarkup(createElement(InterventionsPage, { civ, world: world(), busy: false }));
    expect(html).toContain('ov-ivs step mo');
    expect(html).toContain('620 年 7 月起');
    expect(html).toContain('620 年 7 月分出「夏线」，以下 1 条为这一支新增');
    // 保住王室在 playInterventions 偏移下标 1 对齐 civ.interventions,能补出挡下结果或期间无改朝
    expect(html).toMatch(/保住王室，一直有效；(?:挡下|期间没有要改朝的时候)/);
  }, 120_000);

  it('不在逐年推演时「我的干预」与普通模式一致(列表、数字、空状态,不计入待推演单子)', () => {
    const base = baseCiv();
    const a = aliveKeys(base, 600, 1)[0];

    // 普通模式空状态(即使待推演单子里有干预,也不计入、不显示)
    setEdits({ ...EMPTY_EDITS });
    queueIntervention({ kind: 'protect', a, from: 600 }, '测试国:保护');
    expect(overviewInterventionCount(EMPTY_EDITS, getPending())).toBe(0);
    const htmlEmpty = renderOverview(base);
    expect(htmlEmpty).toContain('我的干预 0');
    expect(htmlEmpty).toContain('未干预');
    expect(htmlEmpty).toContain('还没有干预。点击地图上的国家,选择「干预历史」。');
    expect(htmlEmpty).not.toContain('下一步生效');

    // 普通模式有 1 条干预:沿用「撤销」按钮、无逐年推演组头
    const ivs: Intervention[] = [{ kind: 'protect', a, from: 600 }];
    const normalEdits: WorldEdits = { ...EMPTY_EDITS, interventions: ivs };
    const civ = generateCiv(world(), { endYear: 1000, interventions: ivs });
    setEdits(normalEdits);
    expect(overviewInterventionCount(normalEdits, getPending())).toBe(1);
    const htmlNormal = renderOverview(civ);
    expect(htmlNormal).toContain('我的干预 1');
    expect(htmlNormal).toContain('干预了 1 处');
    expect(countIvRows(htmlNormal)).toBe(1);
    expect(htmlNormal).toContain('data-act="iv-undo"');
    expect(htmlNormal).toContain('撤销');
    expect(htmlNormal).not.toContain('data-act="iv-rewind"');
    expect(htmlNormal).not.toContain('data-testid="iv-step"');
  }, 120_000);
});
