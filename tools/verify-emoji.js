#!/usr/bin/env node
/* 表情素材一致性校验 —— 改任何和表情有关的常量后跑一遍。
 *
 * 为什么需要它：2026-12-26 快捷条里写了 q193，但 QQ 官方素材里 193 号没有
 * 静态 PNG（只有动图），结果快捷条上出现一个 20px 的破图空白，肉眼极难发现。
 * 手工挑 id 一定会犯这种错，所以把它做成机器校验。
 *
 * 检查四件事：
 *   1. EMOJI_QUICK 每一项都在磁盘上存在
 *   2. EMOJI_ALL 与磁盘文件一一对应（无缺失、无多余、无重复）
 *   3. EMOJI_LABEL 覆盖 EMOJI_ALL（不能有「表情」这种兜底名）
 *   4. LEGACY_MAP 的目标值全部落在 EMOJI_ALL 内（老消息不会指向不存在的素材）
 *
 * 用法：node tools/verify-emoji.js    退出码 0 = 全通过
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'collab-shared.js'), 'utf8');
/* 2026-12-28：336 个 QQ 表情素材已移出扩展目录（只留服务器托管 + 本地缓存），
   磁盘比对默认读工作区备份；可用 CC_EMOJI_QQ_DIR 指定其它目录。目录不存在时跳过磁盘检查。 */
const EMOJI_DIR = process.env.CC_EMOJI_QQ_DIR || path.join(path.dirname(ROOT), 'emoji-assets-backup', 'emoji-qq');
const HAS_DISK = fs.existsSync(EMOJI_DIR);

function grabArray(name) {
    const m = new RegExp('var\\s+' + name + '\\s*=\\s*\\[([\\s\\S]*?)\\];').exec(SRC);
    if (!m) throw new Error('找不到 ' + name);
    return Array.from(m[1].matchAll(/'q(\d+)'/g)).map(x => Number(x[1]));
}

function grabObject(name) {
    const m = new RegExp('var\\s+' + name + '\\s*=\\s*\\{([\\s\\S]*?)\\n\\s{4}\\};').exec(SRC);
    if (!m) throw new Error('找不到 ' + name);
    const out = {};
    for (const x of m[1].matchAll(/([A-Za-z_]\w*|'(?:[^'\\]|\\.)*')\s*:\s*'([^']*)'/g)) {
        out[x[1].replace(/^'|'$/g, '')] = x[2];
    }
    return out;
}

const quick = grabArray('EMOJI_QUICK');
const all = grabArray('EMOJI_ALL');
const label = grabObject('EMOJI_LABEL');
const legacy = grabObject('LEGACY_MAP');

const onDisk = HAS_DISK
    ? new Set(fs.readdirSync(EMOJI_DIR).filter(f => f.endsWith('.webp')).map(f => Number(f.replace('.webp', ''))))
    : null;

const problems = [];

// 1. 快捷条
if (onDisk) {
    for (const id of quick) {
        if (!onDisk.has(id)) problems.push(`EMOJI_QUICK 里的 q${id} 在 ${EMOJI_DIR} 里没有素材`);
    }
}
if (new Set(quick).size !== quick.length) problems.push('EMOJI_QUICK 有重复项');

// 2. 全集
const allSet = new Set(all);
if (onDisk) {
    for (const id of all) {
        if (!onDisk.has(id)) problems.push(`EMOJI_ALL 里的 q${id} 缺素材文件`);
    }
    for (const id of onDisk) {
        if (!allSet.has(id)) problems.push(`磁盘上的 ${id}.webp 不在 EMOJI_ALL 里（会被漏掉）`);
    }
}
if (allSet.size !== all.length) problems.push('EMOJI_ALL 有重复项');
if (fs.existsSync(path.join(ROOT, 'assets', 'emoji-qq'))) {
    problems.push('素材仍在扩展目录 assets/emoji-qq/，应只保留服务器托管');
}

// 3. 中文名
for (const id of all) {
    if (!label['q' + id]) problems.push(`EMOJI_LABEL 缺 q${id} 的中文名`);
}

// 4. 历史映射
for (const [oldId, target] of Object.entries(legacy)) {
    const n = Number(target.slice(1));
    if (!allSet.has(n)) problems.push(`LEGACY_MAP[${oldId}] -> ${target} 不在 EMOJI_ALL 里`);
}

const sizeKB = onDisk ? (Array.from(onDisk).reduce((s, id) => {
    try { return s + fs.statSync(path.join(EMOJI_DIR, id + '.webp')).size; } catch { return s; }
}, 0) / 1024).toFixed(1) : '不在扩展目录';

if (problems.length) {
    console.error(`FAIL  ${problems.length} 个问题：`);
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
}
console.log(`OK  快捷 ${quick.length}｜全集 ${all.length}｜磁盘 ${onDisk ? onDisk.size + '（备份，扩展目录已不含素材）' : '未检查（服务器托管）'}｜中文名 ${Object.keys(label).length}｜历史映射 ${Object.keys(legacy).length}｜素材 ${sizeKB}${onDisk ? ' KB' : ''}`);
if (!HAS_DISK) console.log('提示：未找到备份目录，已跳过磁盘一致性检查；可用 CC_EMOJI_QQ_DIR 指向备份。');
process.exit(0);
