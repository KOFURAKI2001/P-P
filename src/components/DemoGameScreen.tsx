import { useState } from 'react';
import {
  ArrowLeft,
  Backpack,
  Check,
  Coins,
  Gem,
  Mail,
  MessageSquare,
  ScrollText,
  Settings,
  Shield,
  ShoppingBag,
  Star,
  Sword,
  Swords,
  Users,
  X,
} from 'lucide-react';
import type { Box2D, DemoGameState, DemoSceneKind } from '../types';
import { DEMO_ASSETS, DEMO_ITEMS, DEMO_SCENE_BUTTONS, DEMO_STAGES } from '../data/demoGames';

interface DemoGameScreenProps {
  kind: DemoSceneKind;
  state: DemoGameState;
}

function posStyle(box: Box2D) {
  return {
    left: `${box.xmin / 10}%`,
    top: `${box.ymin / 10}%`,
    width: `${(box.xmax - box.xmin) / 10}%`,
    height: `${(box.ymax - box.ymin) / 10}%`,
  };
}

function getBtnBox(kind: DemoSceneKind, id: string): Box2D {
  return DEMO_SCENE_BUTTONS[kind].find((b) => b.id === id)!.box;
}

function Backdrop({ src, alt, dimClass }: { src: string; alt: string; dimClass?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover select-none pointer-events-none"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1C2333] via-[#131823] to-[#261D14]" />
      )}
      <div
        className={`absolute inset-0 pointer-events-none ${
          dimClass ?? 'bg-gradient-to-b from-black/55 via-black/15 to-black/75'
        }`}
      />
    </>
  );
}

export function DemoGameScreen({ kind, state }: DemoGameScreenProps) {
  if (kind === 'rpg_lobby') {
    const mailBox = getBtnBox(kind, 'lobby_mail');
    const questBox = getBtnBox(kind, 'lobby_quest');
    const settingsBox = getBtnBox(kind, 'lobby_settings');
    const armoryBox = getBtnBox(kind, 'lobby_armory');
    const heroBox = getBtnBox(kind, 'lobby_hero');
    const shopBox = getBtnBox(kind, 'lobby_shop');
    const guildBox = getBtnBox(kind, 'lobby_guild');
    const friendsBox = getBtnBox(kind, 'lobby_friends');
    const chatBox = getBtnBox(kind, 'lobby_chat');
    const stagesBox = getBtnBox(kind, 'lobby_stages');
    const playBox = getBtnBox(kind, 'lobby_play');

    return (
      <div className="relative h-full w-full overflow-hidden @container select-none pointer-events-none">
        <Backdrop src={DEMO_ASSETS.lobby} alt="ฉากหน้าหลักเกม Aether Vanguard" />

        {/* Static top-left player info HUD */}
        <div className="absolute left-[2.8%] top-[3.6%] flex items-center gap-[1.4cqw] rounded-md bg-[#0C1018]/80 px-[1.8cqw] py-[1cqw] border border-white/15 backdrop-blur-xs">
          <div className="flex h-[4cqw] w-[4cqw] items-center justify-center rounded bg-amber-500/20 text-amber-300 border border-amber-400/40 font-display text-[1.7cqw] font-bold">
            42
          </div>
          <div className="leading-tight">
            <div className="text-[1.7cqw] font-semibold text-white">Kaelen</div>
            <div className="flex items-center gap-[1.2cqw] text-[1.3cqw] text-slate-300 font-mono tabular-nums">
              <span className="inline-flex items-center gap-[0.4cqw]">
                <Coins className="h-[1.3cqw] w-[1.3cqw] text-amber-400" />
                {state.gold.toLocaleString()}
              </span>
              <span className="inline-flex items-center gap-[0.4cqw]">
                <Gem className="h-[1.3cqw] w-[1.3cqw] text-sky-400" />
                {state.gems.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Top-right icon buttons */}
        {[
          { box: mailBox, icon: Mail, label: 'จดหมาย', dot: !state.mailClaimed },
          { box: questBox, icon: ScrollText, label: 'ภารกิจ', dot: !state.questClaimed },
          { box: settingsBox, icon: Settings, label: 'ตั้งค่า', dot: false },
        ].map(({ box, icon: Icon, label, dot }) => (
          <div
            key={label}
            style={posStyle(box)}
            className="absolute flex items-center justify-center rounded-md bg-[#0D121B]/85 border border-white/20 text-slate-100"
          >
            <Icon className="h-[2.3cqw] w-[2.3cqw]" />
            {dot && (
              <span className="absolute right-[10%] top-[10%] h-[0.9cqw] w-[0.9cqw] rounded-full bg-amber-400" />
            )}
          </div>
        ))}

        {/* Left vertical menu buttons */}
        {[
          { box: armoryBox, icon: Backpack, label: 'คลังอุปกรณ์' },
          { box: heroBox, icon: Shield, label: 'ตัวละคร' },
          { box: shopBox, icon: ShoppingBag, label: 'ร้านค้า' },
          { box: guildBox, icon: Users, label: 'กิลด์' },
        ].map(({ box, icon: Icon, label }) => (
          <div
            key={label}
            style={posStyle(box)}
            className="absolute flex items-center gap-[1.1cqw] rounded-md bg-[#0D121B]/82 border border-white/18 px-[1.6cqw] text-[1.65cqw] font-semibold text-slate-100 backdrop-blur-xs"
          >
            <Icon className="h-[2cqw] w-[2cqw] text-amber-300 shrink-0" />
            <span className="truncate">{label}</span>
          </div>
        ))}

        {/* Bottom-left utility buttons */}
        {[
          { box: friendsBox, icon: Users, label: 'เพื่อน' },
          { box: chatBox, icon: MessageSquare, label: 'แชท' },
        ].map(({ box, icon: Icon, label }) => (
          <div
            key={label}
            style={posStyle(box)}
            className="absolute flex items-center justify-center gap-[0.8cqw] rounded-md bg-[#0D121B]/84 border border-white/18 text-[1.5cqw] font-semibold text-slate-200"
          >
            <Icon className="h-[1.7cqw] w-[1.7cqw] text-slate-300 shrink-0" />
            <span>{label}</span>
          </div>
        ))}

        {/* Right primary buttons */}
        <div
          style={posStyle(stagesBox)}
          className="absolute flex items-center justify-between rounded-md bg-[#111722]/88 border border-white/25 px-[2.2cqw] text-slate-100"
        >
          <span className="text-[1.8cqw] font-semibold">เลือกด่านรบ</span>
          <span className="text-[1.35cqw] text-amber-300 font-mono tabular-nums">3-2</span>
        </div>

        <div
          style={posStyle(playBox)}
          className="absolute flex flex-col items-start justify-center rounded-md bg-gradient-to-r from-[#D97706] to-[#F59E0B] border border-amber-200/70 px-[2.6cqw] text-[#0B0E14] shadow-lg"
        >
          <div className="flex items-center gap-[1cqw] text-[2.9cqw] font-bold leading-none">
            <Swords className="h-[2.8cqw] w-[2.8cqw]" />
            <span>เริ่มออกรบ</span>
          </div>
          <span className="mt-[0.5cqw] text-[1.35cqw] font-semibold text-[#0B0E14]/80">
            บทที่ 3 · ลานจอดฐานหน้า
          </span>
        </div>
      </div>
    );
  }

  if (kind === 'rpg_armory') {
    const items = DEMO_ITEMS.filter((i) => i.type === state.armoryTab);
    const selected = DEMO_ITEMS.find((i) => i.id === state.selectedItemId) ?? items[0];
    const selectedLv = state.itemLevels[selected.id] ?? selected.level;
    const isEquipped =
      selected.id === state.equippedWeaponId || selected.id === state.equippedArmorId;
    const upgradeCost = 400 + selectedLv * 30;
    const bonus = (selectedLv - selected.level) * 14;

    return (
      <div className="relative h-full w-full overflow-hidden @container select-none pointer-events-none">
        <Backdrop
          src={DEMO_ASSETS.armory}
          alt="ฉากคลังอุปกรณ์"
          dimClass="bg-gradient-to-b from-black/72 via-black/48 to-black/82"
        />

        {/* Top bar */}
        <div
          style={posStyle(getBtnBox(kind, 'arm_back'))}
          className="absolute flex items-center justify-center gap-[0.8cqw] rounded-md bg-[#111722]/90 border border-white/22 text-[1.6cqw] font-semibold text-white"
        >
          <ArrowLeft className="h-[1.8cqw] w-[1.8cqw]" />
          <span>ย้อนกลับ</span>
        </div>

        {(
          [
            { id: 'arm_tab_weapon', label: 'อาวุธ', active: state.armoryTab === 'weapon' },
            { id: 'arm_tab_armor', label: 'ชุดเกราะ', active: state.armoryTab === 'armor' },
          ] as const
        ).map((tab) => (
          <div
            key={tab.id}
            style={posStyle(getBtnBox(kind, tab.id))}
            className={`absolute flex items-center justify-center rounded-md border text-[1.65cqw] font-semibold ${
              tab.active
                ? 'bg-amber-500 text-[#0B0E14] border-amber-300'
                : 'bg-[#111722]/85 text-slate-200 border-white/18'
            }`}
          >
            {tab.label}
          </div>
        ))}

        {/* Static gold counter */}
        <div className="absolute right-[3.2%] top-[5%] flex items-center gap-[0.7cqw] text-[1.6cqw] font-mono tabular-nums text-amber-300">
          <Coins className="h-[1.8cqw] w-[1.8cqw]" />
          <span>{state.gold.toLocaleString()}</span>
        </div>

        {/* 2x2 item slots */}
        {items.map((item, idx) => {
          const box = getBtnBox(kind, `arm_slot_${idx}`);
          const lv = state.itemLevels[item.id] ?? item.level;
          const active = item.id === selected.id;
          const eq = item.id === state.equippedWeaponId || item.id === state.equippedArmorId;
          return (
            <div
              key={item.id}
              style={posStyle(box)}
              className={`absolute flex flex-col justify-between rounded-lg border p-[1.8cqw] ${
                active
                  ? 'bg-[#1B2332]/92 border-amber-400/80'
                  : 'bg-[#0F141E]/86 border-white/16'
              }`}
            >
              <div className="flex items-start justify-between text-[1.25cqw]">
                <span className="text-amber-300">{item.rarity}</span>
                {eq && <span className="text-emerald-400 font-semibold">สวมใส่</span>}
              </div>
              <div className="flex items-center justify-center my-auto">
                {item.type === 'weapon' ? (
                  <Sword className="h-[5.4cqw] w-[5.4cqw] text-slate-200" />
                ) : (
                  <Shield className="h-[5.4cqw] w-[5.4cqw] text-slate-200" />
                )}
              </div>
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-[1.65cqw] font-semibold text-white truncate">{item.name}</span>
                <span className="text-[1.3cqw] font-mono tabular-nums text-slate-300 shrink-0">
                  Lv.{lv}
                </span>
              </div>
            </div>
          );
        })}

        {/* Right detail surface (non-clickable background) */}
        <div className="absolute left-[58.4%] top-[19.2%] w-[38.4%] h-[73%] rounded-lg bg-[#0E131D]/90 border border-white/16 p-[2.6cqw] flex flex-col">
          <div className="text-[1.3cqw] text-amber-300">{selected.rarity}</div>
          <div className="mt-[0.3cqw] text-[2.4cqw] font-semibold text-white leading-tight">
            {selected.name}
          </div>
          <div className="mt-[0.4cqw] text-[1.35cqw] font-mono tabular-nums text-slate-400">
            Lv.{selectedLv} {isEquipped ? '· กำลังสวมใส่' : ''}
          </div>
          <div className="mt-[2.2cqw] grid grid-cols-2 gap-[1.2cqw] border-y border-white/10 py-[1.6cqw]">
            <div>
              <div className="text-[1.2cqw] text-slate-400">พลังโจมตี</div>
              <div className="text-[2.1cqw] font-mono font-semibold tabular-nums text-white">
                {selected.atk + bonus}
              </div>
            </div>
            <div>
              <div className="text-[1.2cqw] text-slate-400">พลังป้องกัน</div>
              <div className="text-[2.1cqw] font-mono font-semibold tabular-nums text-white">
                {selected.def + Math.round(bonus * 0.6)}
              </div>
            </div>
          </div>
          <p className="mt-[1.8cqw] text-[1.35cqw] leading-relaxed text-slate-300">
            {selected.desc}
          </p>
        </div>

        {/* Detail action buttons */}
        <div
          style={posStyle(getBtnBox(kind, 'arm_upgrade'))}
          className="absolute flex flex-col items-center justify-center rounded-md bg-[#1F2A3D] border border-white/24 text-white"
        >
          <span className="text-[1.6cqw] font-semibold">อัปเกรด</span>
          <span className="text-[1.15cqw] font-mono tabular-nums text-amber-300">
            {upgradeCost.toLocaleString()} ทอง
          </span>
        </div>

        <div
          style={posStyle(getBtnBox(kind, 'arm_equip'))}
          className={`absolute flex items-center justify-center gap-[0.6cqw] rounded-md border text-[1.7cqw] font-semibold ${
            isEquipped
              ? 'bg-emerald-700/90 border-emerald-400/60 text-white'
              : 'bg-amber-500 border-amber-300 text-[#0B0E14]'
          }`}
        >
          {isEquipped && <Check className="h-[1.8cqw] w-[1.8cqw]" />}
          <span>{isEquipped ? 'สวมใส่อยู่' : 'สวมใส่'}</span>
        </div>
      </div>
    );
  }

  if (kind === 'rpg_arena') {
    return (
      <div className="relative h-full w-full overflow-hidden @container select-none pointer-events-none">
        <Backdrop
          src={DEMO_ASSETS.arena}
          alt="ฉากเลือกด่านรบ"
          dimClass="bg-gradient-to-b from-black/70 via-black/35 to-black/82"
        />

        <div
          style={posStyle(getBtnBox(kind, 'arena_back'))}
          className="absolute flex items-center justify-center gap-[0.8cqw] rounded-md bg-[#111722]/90 border border-white/22 text-[1.6cqw] font-semibold text-white"
        >
          <ArrowLeft className="h-[1.8cqw] w-[1.8cqw]" />
          <span>ย้อนกลับ</span>
        </div>

        <div className="absolute left-[21%] top-[5.8%] text-[2cqw] font-semibold text-white">
          เลือกด่านยุทธการ
        </div>

        <div
          style={posStyle(getBtnBox(kind, 'arena_armory'))}
          className="absolute flex items-center justify-center gap-[0.7cqw] rounded-md bg-[#111722]/90 border border-white/22 text-[1.55cqw] font-semibold text-white"
        >
          <Backpack className="h-[1.7cqw] w-[1.7cqw] text-amber-300" />
          <span>คลังอุปกรณ์</span>
        </div>

        {DEMO_STAGES.map((stage) => {
          const active = state.selectedStage === stage.id;
          return (
            <div
              key={stage.id}
              style={posStyle(getBtnBox(kind, `arena_stage_${stage.id}`))}
              className={`absolute flex flex-col justify-between rounded-lg border p-[2.2cqw] backdrop-blur-xs ${
                active
                  ? 'bg-[#192232]/92 border-amber-400'
                  : 'bg-[#0D121B]/82 border-white/18'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[1.3cqw] font-mono tabular-nums text-amber-300">
                  {stage.code}
                </span>
                {active && <span className="text-[1.2cqw] text-amber-200 font-semibold">เลือกอยู่</span>}
              </div>
              <div>
                <div className="text-[2.2cqw] font-semibold text-white">{stage.name}</div>
                <div className="mt-[0.6cqw] text-[1.35cqw] text-slate-300">{stage.power}</div>
              </div>
              <div className="border-t border-white/10 pt-[1.2cqw] text-[1.25cqw] text-slate-300">
                {stage.reward}
              </div>
            </div>
          );
        })}

        <div
          style={posStyle(getBtnBox(kind, 'arena_squad'))}
          className="absolute flex items-center justify-center gap-[0.8cqw] rounded-md bg-[#131A26]/90 border border-white/22 text-[1.65cqw] font-semibold text-white"
        >
          <Users className="h-[1.9cqw] w-[1.9cqw]" />
          <span>จัดทีม</span>
        </div>

        <div
          style={posStyle(getBtnBox(kind, 'arena_launch'))}
          className={`absolute flex items-center justify-center gap-[1cqw] rounded-md border text-[2cqw] font-bold ${
            state.battleStarted
              ? 'bg-emerald-600 border-emerald-300 text-white'
              : 'bg-amber-500 border-amber-200 text-[#0B0E14]'
          }`}
        >
          <Swords className="h-[2.2cqw] w-[2.2cqw]" />
          <span>{state.battleStarted ? 'กำลังเข้าสู่ด่าน...' : 'เข้าสู่สนามรบ'}</span>
        </div>
      </div>
    );
  }

  if (kind === 'rpg_settings') {
    const rows: Array<{ id: string; label: string; on: boolean }> = [
      { id: 'set_sfx', label: 'เสียงเอฟเฟกต์ (SFX)', on: state.settings.sfx },
      { id: 'set_music', label: 'เพลงประกอบ', on: state.settings.music },
      { id: 'set_fps', label: 'เฟรมเรตสูง 60 FPS', on: state.settings.fps60 },
      { id: 'set_autolock', label: 'ล็อกเป้าอัตโนมัติ', on: state.settings.autoLock },
      { id: 'set_vib', label: 'การสั่นจอย', on: state.settings.vibration },
    ];

    return (
      <div className="relative h-full w-full overflow-hidden @container select-none pointer-events-none">
        <Backdrop
          src={DEMO_ASSETS.lobby}
          alt="ฉากตั้งค่าเกม"
          dimClass="bg-[#080B10]/78 backdrop-blur-xs"
        />

        {/* Modal container */}
        <div className="absolute left-[16%] top-[8.6%] w-[68%] h-[83%] rounded-xl bg-[#0F141E]/95 border border-white/16 shadow-2xl" />
        <div className="absolute left-[19.6%] top-[13%] text-[2.2cqw] font-semibold text-white">
          ตั้งค่าเกม
        </div>

        <div
          style={posStyle(getBtnBox(kind, 'set_close'))}
          className="absolute flex items-center justify-center rounded-md bg-[#1B2230] border border-white/20 text-slate-200"
        >
          <X className="h-[2.1cqw] w-[2.1cqw]" />
        </div>

        {rows.map((row) => (
          <div
            key={row.id}
            style={posStyle(getBtnBox(kind, row.id))}
            className="absolute flex items-center justify-between rounded-md bg-[#161C28] border border-white/12 px-[2.4cqw]"
          >
            <span className="text-[1.65cqw] text-slate-100">{row.label}</span>
            <div className="flex items-center gap-[1.2cqw]">
              <span className={`text-[1.35cqw] ${row.on ? 'text-emerald-400' : 'text-slate-400'}`}>
                {row.on ? 'เปิด' : 'ปิด'}
              </span>
              <div
                className={`relative h-[2.4cqw] w-[4.4cqw] rounded-full transition-colors ${
                  row.on ? 'bg-emerald-600' : 'bg-slate-700'
                }`}
              >
                <div
                  className={`absolute top-[0.3cqw] h-[1.8cqw] w-[1.8cqw] rounded-full bg-white transition-transform ${
                    row.on ? 'translate-x-[2.3cqw]' : 'translate-x-[0.3cqw]'
                  }`}
                />
              </div>
            </div>
          </div>
        ))}

        <div
          style={posStyle(getBtnBox(kind, 'set_reset'))}
          className="absolute flex items-center justify-center rounded-md bg-[#1A2130] border border-white/20 text-[1.55cqw] font-semibold text-slate-200"
        >
          ค่าเริ่มต้น
        </div>

        <div
          style={posStyle(getBtnBox(kind, 'set_save'))}
          className="absolute flex items-center justify-center rounded-md bg-amber-500 border border-amber-300 text-[1.6cqw] font-semibold text-[#0B0E14]"
        >
          บันทึกและกลับ
        </div>
      </div>
    );
  }

  // portrait_sanctuary
  return (
    <div className="relative h-full w-full overflow-hidden @container select-none pointer-events-none">
      <Backdrop
        src={DEMO_ASSETS.sanctuary}
        alt="ฉากหอคอยลอยฟ้าแนวตั้ง"
        dimClass="bg-gradient-to-b from-black/50 via-transparent to-black/82"
      />

      <div
        style={posStyle(getBtnBox(kind, 'san_reward'))}
        className="absolute flex items-center justify-center gap-[1.8cqw] rounded-md bg-[#0E131D]/85 border border-white/20 text-[3.4cqw] font-semibold text-white"
      >
        <Mail className="h-[3.8cqw] w-[3.8cqw] text-amber-300" />
        <span>{state.sanctuaryRewardClaimed ? 'รับแล้ว' : 'รางวัลรายวัน'}</span>
      </div>

      <div
        style={posStyle(getBtnBox(kind, 'san_auto'))}
        className={`absolute flex items-center justify-center rounded-md border text-[3.2cqw] font-semibold ${
          state.sanctuaryAuto
            ? 'bg-emerald-700/90 border-emerald-400/60 text-white'
            : 'bg-[#0E131D]/85 border-white/20 text-slate-200'
        }`}
      >
        {state.sanctuaryAuto ? 'อัตโนมัติ: เปิด' : 'อัตโนมัติ: ปิด'}
      </div>

      <div className="absolute inset-x-0 top-[56%] text-center">
        <div className="text-[3.4cqw] text-amber-200 font-semibold">หอคอยลอยฟ้า</div>
        <div className="text-[6.8cqw] font-display font-bold text-white tabular-nums drop-shadow">
          ชั้นที่ {state.sanctuaryFloor}
        </div>
      </div>

      <div
        style={posStyle(getBtnBox(kind, 'san_climb'))}
        className="absolute flex items-center justify-center gap-[2.2cqw] rounded-lg bg-amber-500 border border-amber-200 text-[4.5cqw] font-bold text-[#0B0E14] shadow-lg"
      >
        <Swords className="h-[4.8cqw] w-[4.8cqw]" />
        <span>ท้าทายหอคอย</span>
      </div>

      <div
        style={posStyle(getBtnBox(kind, 'san_sum1'))}
        className="absolute flex items-center justify-center gap-[1.5cqw] rounded-md bg-[#111722]/90 border border-white/24 text-[3.5cqw] font-semibold text-white"
      >
        <Star className="h-[3.6cqw] w-[3.6cqw] text-sky-300" />
        <span>อัญเชิญ x1</span>
      </div>

      <div
        style={posStyle(getBtnBox(kind, 'san_sum10'))}
        className="absolute flex items-center justify-center gap-[1.5cqw] rounded-md bg-[#243046]/95 border border-amber-300/60 text-[3.5cqw] font-semibold text-amber-200"
      >
        <Star className="h-[3.6cqw] w-[3.6cqw] text-amber-300" />
        <span>อัญเชิญ x10</span>
      </div>

      {(
        [
          { id: 'san_tab_home', label: 'หน้าหลัก', active: true },
          { id: 'san_tab_hero', label: 'ฮีโร่', active: false },
          { id: 'san_tab_bag', label: 'กระเป๋า', active: false },
          { id: 'san_tab_shop', label: 'ร้านค้า', active: false },
        ] as const
      ).map((tab) => (
        <div
          key={tab.id}
          style={posStyle(getBtnBox(kind, tab.id))}
          className={`absolute flex items-center justify-center rounded-md border text-[3.1cqw] font-semibold ${
            tab.active
              ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
              : 'bg-[#0C1018]/90 border-white/15 text-slate-300'
          }`}
        >
          {tab.label}
        </div>
      ))}
    </div>
  );
}
