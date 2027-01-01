import type { CloudProps } from './cloud';
import { useState } from 'react';
import { FileArchive, ArrowRight, CheckCircle2 } from 'lucide-react';
import { data, cloudLabels, Check, Figures, Options, Section, Note } from './parts';

const v = data.vault;
const scopes = [
  ['all', '全部已识别'],
  ['no', '确认无云存档'],
  ['manual', '自己勾选'],
] as const;
export function Vault({ support }: CloudProps) {
  const source = v.rows.map((r) => {
    const status = support.list.find((g) => g.appid === r.appid)!;
    return { ...r, cloud: status.cloud, manual: status.manual };
  });
  const [scope, setScope] = useState<(typeof scopes)[number][0]>('all');
  const [chosen, setChosen] = useState([901, 904]);
  const [show, setShow] = useState(false);
  const include = (r: (typeof v.rows)[number]) =>
    scope === 'all' || (scope === 'no' ? r.cloud === 'no' : chosen.includes(r.appid));
  const rows = source.filter(include);
  const ready = rows.filter((r) => r.status === 'saved');
  const key = ready.map((r) => r.appid).join('-');
  const length = ready.reduce((n, r) => r.bytes + n, 0);
  const url = data.bundles[key];
  return (
    <>
      <div className="bar">
        <Options value={scope} items={scopes} label="导出范围" change={setScope} />
        {url ? (
          <a className="button primary" href={url} download={'PickDeck-demo-' + key + '.zip'}>
            <FileArchive size={18} />
            下载 {ready.length} 份模拟存档
          </a>
        ) : (
          <span>还没有可导出的存档</span>
        )}
      </div>
      <Section title="检查备份范围" action={<small>可在「估值与平台 → 平台支持」核实云存档</small>}>
        <Figures
          items={[
            ['可以导出', ready.length + ' 款'],
            ['文件原始大小', length / 1024 + ' KB'],
            ['将跳过', rows.length - ready.length + ' 款'],
            ['云支持未知', rows.filter((r) => r.cloud === 'unknown').length + ' 款'],
          ]}
        />
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>游戏</th>
                <th>Steam 云存档</th>
                <th>原始大小</th>
                <th>预检结果</th>
              </tr>
            </thead>
            <tbody>
              {source.map((r) => (
                <tr key={r.appid} className={include(r) ? '' : 'excluded'}>
                  <th>
                    {scope === 'manual' ? (
                      <Check
                        label={r.name}
                        active={chosen.includes(r.appid)}
                        onChange={(on) =>
                          setChosen(on ? [...chosen, r.appid] : chosen.filter((id) => id !== r.appid))
                        }
                      />
                    ) : (
                      r.name
                    )}
                  </th>
                  <td data-label="Steam 云存档">
                    {r.manual ? '手动 · ' : ''}
                    {cloudLabels[r.cloud]}
                  </td>
                  <td data-label="原始大小">{r.bytes ? r.bytes / 1024 + ' KB' : '—'}</td>
                  <td data-label="预检结果">
                    {!include(r) ? (
                      '未选入'
                    ) : r.status === 'saved' ? (
                      <span className="good">可导出 · {r.files} 个文件</span>
                    ) : (
                      r.reason
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Note>
          每款游戏有独立 ZIP 和 SHA-256
          校验值。游戏运行状态未知、仍在运行或找不到存档时会跳过。无云模式还会排除云支持未知和信息冲突的游戏。
        </Note>
      </Section>
      <Section
        title="从电脑到另一台设备"
        action={
          <button onClick={() => setShow(!show)} aria-expanded={show}>
            {show ? '收起详情' : '查看恢复记录'}
            <ArrowRight size={16} />
          </button>
        }
      >
        <div className="checks">
          {[
            '归档校验通过',
            '本地副本已复核',
            '恢复 ' + v.restored + ' 个文件',
            v.rolledBack ? '已回滚到原文件' : '待回滚',
          ].map((t) => (
            <span key={t}>
              <CheckCircle2 size={17} />
              {t}
            </span>
          ))}
        </div>
        {show && (
          <div className="detail-copy">
            <p>
              演练用的是「纸上花园」。在另一处临时目录按 Proton
              的路径规则预览恢复，先备份原文件，再恢复，核对内容后手动回滚。没有上传至网盘。
            </p>
            <p>
              清理前有 {v.versions} 份普通备份，保留最近 3 份和固定的 {v.pinned} 份，移除了 {v.removed}{' '}
              份。回滚副本单独保留。
            </p>
            <p>
              另行迁移的脱敏数据包含 {v.portable.games} 款模拟游戏和 {v.portable.completed} 个通关标记，SQLite
              副本 {v.portable.bytes / 1024} KB，重新打开后通过完整性检查。
            </p>
          </div>
        )}
      </Section>
    </>
  );
}
