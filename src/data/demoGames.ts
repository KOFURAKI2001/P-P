import type {
  DemoGameState,
  DemoSceneKind,
  DemoWeapon,
  GameProfile,
  VirtualButton,
} from '../types';

export const DEMO_ASSETS = {
  lobby: '/src/assets/images/rpg_citadel_lobby_1797511871783.jpg',
  armory: '/src/assets/images/rpg_armory_hall_1797511871786.jpg',
  arena: '/src/assets/images/arena_outpost_map_1797511871518.jpg',
  sanctuary: '/src/assets/images/tower_sanctuary_view_1797511874901.jpg',
} as const;

export const DEMO_ITEMS: DemoWeapon[] = [
  {
    id: 'w_sunblade',
    name: 'ดาบสุริยัน',
    type: 'weapon',
    rarity: 'ระดับ 5 ดาว',
    level: 24,
    atk: 482,
    def: 18,
    desc: 'ดาบเหล็กกล้าชุบเพลิง เพิ่มพลังโจมตีเมื่อใช้สกิลต่อเนื่อง',
  },
  {
    id: 'w_ironhalberd',
    name: 'ง้าวปราการ',
    type: 'weapon',
    rarity: 'ระดับ 4 ดาว',
    level: 16,
    atk: 348,
    def: 52,
    desc: 'ระยะโจมตีกว้าง ทะลวงเกราะศัตรูแถวหน้าได้ดี',
  },
  {
    id: 'w_duskbow',
    name: 'ธนูสนธยา',
    type: 'weapon',
    rarity: 'ระดับ 4 ดาว',
    level: 12,
    atk: 312,
    def: 12,
    desc: 'ความเร็วในการยิงสูง เหมาะสำหรับการโจมตีระยะไกล',
  },
  {
    id: 'w_frostaxe',
    name: 'ขวานเหมันต์',
    type: 'weapon',
    rarity: 'ระดับ 5 ดาว',
    level: 19,
    atk: 446,
    def: 34,
    desc: 'ฟาดฟันหนักหน่วง ลดความเร็วศัตรูชั่วคราว',
  },
  {
    id: 'a_vanguard',
    name: 'เกราะแนวหน้า',
    type: 'armor',
    rarity: 'ระดับ 5 ดาว',
    level: 20,
    atk: 14,
    def: 390,
    desc: 'เกราะเหล็กผสมน้ำหนักเบา ลดความเสียหายทางกายภาพ 18%',
  },
  {
    id: 'a_citadel',
    name: 'เสื้อคลุมป้อมปราการ',
    type: 'armor',
    rarity: 'ระดับ 4 ดาว',
    level: 14,
    atk: 26,
    def: 278,
    desc: 'เสริมความทนทานธาตุและฟื้นฟูพลังกายเร็วขึ้น',
  },
  {
    id: 'a_nomad',
    name: 'เกราะหนังลาดตระเวน',
    type: 'armor',
    rarity: 'ระดับ 4 ดาว',
    level: 11,
    atk: 42,
    def: 224,
    desc: 'เพิ่มความคล่องตัวและอัตราหลบหลีกขณะต่อสู้',
  },
  {
    id: 'a_warden',
    name: 'เกราะผู้พิทักษ์',
    type: 'armor',
    rarity: 'ระดับ 5 ดาว',
    level: 18,
    atk: 0,
    def: 430,
    desc: 'พลังป้องกันสูงสุดในคลัง สร้างโล่คุ้มกันเมื่อเริ่มด่าน',
  },
];

export const DEMO_STAGES = [
  {
    id: 1,
    code: 'บทที่ 3-1',
    name: 'ด่านสันเขา',
    power: 'แนะนำพลัง 4,200',
    reward: 'ทอง +1,200 · หินตีบวก',
  },
  {
    id: 2,
    code: 'บทที่ 3-2',
    name: 'ลานจอดฐานหน้า',
    power: 'แนะนำพลัง 5,800',
    reward: 'ทอง +1,850 · คริสตัล',
  },
  {
    id: 3,
    code: 'บทที่ 3-3',
    name: 'หอบัญชาการ',
    power: 'แนะนำพลัง 7,400',
    reward: 'ทอง +2,600 · หีบหายาก',
  },
];

export function createInitialDemoState(): DemoGameState {
  const itemLevels: Record<string, number> = {};
  for (const item of DEMO_ITEMS) {
    itemLevels[item.id] = item.level;
  }
  return {
    gold: 18450,
    gems: 1240,
    mailClaimed: false,
    questClaimed: false,
    armoryTab: 'weapon',
    selectedItemId: 'w_sunblade',
    equippedWeaponId: 'w_sunblade',
    equippedArmorId: 'a_vanguard',
    itemLevels,
    selectedStage: 2,
    battleStarted: false,
    settings: {
      sfx: true,
      music: true,
      fps60: true,
      autoLock: false,
      vibration: true,
    },
    sanctuaryFloor: 28,
    sanctuarySummons: 0,
    sanctuaryAuto: false,
    sanctuaryRewardClaimed: false,
  };
}

export const DEMO_SCENE_BUTTONS: Record<DemoSceneKind, VirtualButton[]> = {
  rpg_lobby: [
    {
      id: 'lobby_mail',
      label: 'จดหมาย',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 36, xmin: 724, ymax: 112, xmax: 800 },
    },
    {
      id: 'lobby_quest',
      label: 'ภารกิจ',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 36, xmin: 814, ymax: 112, xmax: 890 },
    },
    {
      id: 'lobby_settings',
      label: 'ตั้งค่า',
      category: 'menu',
      shortcut: 'START',
      gesture: 'tap',
      box: { ymin: 36, xmin: 904, ymax: 112, xmax: 974 },
      targetSceneId: 'scene_settings',
    },
    {
      id: 'lobby_armory',
      label: 'คลังอุปกรณ์',
      category: 'menu',
      shortcut: 'Y',
      gesture: 'tap',
      box: { ymin: 224, xmin: 28, ymax: 306, xmax: 208 },
      targetSceneId: 'scene_armory',
    },
    {
      id: 'lobby_hero',
      label: 'ตัวละคร',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 326, xmin: 28, ymax: 408, xmax: 208 },
    },
    {
      id: 'lobby_shop',
      label: 'ร้านค้า',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 428, xmin: 28, ymax: 510, xmax: 208 },
    },
    {
      id: 'lobby_guild',
      label: 'กิลด์',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 530, xmin: 28, ymax: 612, xmax: 208 },
    },
    {
      id: 'lobby_friends',
      label: 'เพื่อน',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 862, xmin: 28, ymax: 944, xmax: 148 },
    },
    {
      id: 'lobby_chat',
      label: 'แชท',
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 862, xmin: 162, ymax: 944, xmax: 274 },
    },
    {
      id: 'lobby_stages',
      label: 'เลือกด่านรบ',
      category: 'menu',
      shortcut: 'X',
      gesture: 'tap',
      box: { ymin: 640, xmin: 696, ymax: 738, xmax: 968 },
      targetSceneId: 'scene_arena',
    },
    {
      id: 'lobby_play',
      label: 'เริ่มออกรบ',
      category: 'action',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 766, xmin: 650, ymax: 938, xmax: 968 },
      targetSceneId: 'scene_arena',
    },
  ],
  rpg_armory: [
    {
      id: 'arm_back',
      label: 'ย้อนกลับ',
      category: 'back',
      shortcut: 'B',
      gesture: 'tap',
      box: { ymin: 38, xmin: 28, ymax: 114, xmax: 174 },
      targetSceneId: 'scene_lobby',
    },
    {
      id: 'arm_tab_weapon',
      label: 'อาวุธ',
      category: 'tab',
      shortcut: 'LB',
      gesture: 'tap',
      box: { ymin: 38, xmin: 214, ymax: 114, xmax: 368 },
    },
    {
      id: 'arm_tab_armor',
      label: 'ชุดเกราะ',
      category: 'tab',
      shortcut: 'RB',
      gesture: 'tap',
      box: { ymin: 38, xmin: 384, ymax: 114, xmax: 538 },
    },
    {
      id: 'arm_slot_0',
      label: 'ช่องที่ 1',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 192, xmin: 36, ymax: 514, xmax: 278 },
    },
    {
      id: 'arm_slot_1',
      label: 'ช่องที่ 2',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 192, xmin: 298, ymax: 514, xmax: 540 },
    },
    {
      id: 'arm_slot_2',
      label: 'ช่องที่ 3',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 540, xmin: 36, ymax: 862, xmax: 278 },
    },
    {
      id: 'arm_slot_3',
      label: 'ช่องที่ 4',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 540, xmin: 298, ymax: 862, xmax: 540 },
    },
    {
      id: 'arm_upgrade',
      label: 'อัปเกรด',
      category: 'action',
      shortcut: 'X',
      gesture: 'tap',
      box: { ymin: 778, xmin: 608, ymax: 892, xmax: 774 },
    },
    {
      id: 'arm_equip',
      label: 'สวมใส่',
      category: 'action',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 778, xmin: 790, ymax: 892, xmax: 944 },
    },
  ],
  rpg_arena: [
    {
      id: 'arena_back',
      label: 'ย้อนกลับ',
      category: 'back',
      shortcut: 'B',
      gesture: 'tap',
      box: { ymin: 38, xmin: 28, ymax: 114, xmax: 174 },
      targetSceneId: 'scene_lobby',
    },
    {
      id: 'arena_armory',
      label: 'คลังอุปกรณ์',
      category: 'menu',
      shortcut: 'Y',
      gesture: 'tap',
      box: { ymin: 38, xmin: 796, ymax: 114, xmax: 968 },
      targetSceneId: 'scene_armory',
    },
    {
      id: 'arena_stage_1',
      label: 'ด่านสันเขา',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 256, xmin: 42, ymax: 700, xmax: 332 },
    },
    {
      id: 'arena_stage_2',
      label: 'ลานจอดฐานหน้า',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 256, xmin: 355, ymax: 700, xmax: 645 },
    },
    {
      id: 'arena_stage_3',
      label: 'หอบัญชาการ',
      category: 'slot',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 256, xmin: 668, ymax: 700, xmax: 958 },
    },
    {
      id: 'arena_squad',
      label: 'จัดทีม',
      category: 'menu',
      shortcut: 'X',
      gesture: 'tap',
      box: { ymin: 790, xmin: 42, ymax: 912, xmax: 238 },
    },
    {
      id: 'arena_launch',
      label: 'เข้าสู่สนามรบ',
      category: 'action',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 790, xmin: 668, ymax: 912, xmax: 958 },
    },
  ],
  rpg_settings: [
    {
      id: 'set_close',
      label: 'ปิด',
      category: 'back',
      shortcut: 'B',
      gesture: 'tap',
      box: { ymin: 112, xmin: 716, ymax: 184, xmax: 806 },
      targetSceneId: 'scene_lobby',
    },
    {
      id: 'set_sfx',
      label: 'เสียงเอฟเฟกต์',
      category: 'toggle',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 218, xmin: 196, ymax: 310, xmax: 804 },
    },
    {
      id: 'set_music',
      label: 'เพลงประกอบ',
      category: 'toggle',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 330, xmin: 196, ymax: 422, xmax: 804 },
    },
    {
      id: 'set_fps',
      label: 'เฟรมเรต 60 FPS',
      category: 'toggle',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 442, xmin: 196, ymax: 534, xmax: 804 },
    },
    {
      id: 'set_autolock',
      label: 'ล็อกเป้าอัตโนมัติ',
      category: 'toggle',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 554, xmin: 196, ymax: 646, xmax: 804 },
    },
    {
      id: 'set_vib',
      label: 'การสั่นจอย',
      category: 'toggle',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 666, xmin: 196, ymax: 758, xmax: 804 },
    },
    {
      id: 'set_reset',
      label: 'ค่าเริ่มต้น',
      category: 'menu',
      shortcut: 'X',
      gesture: 'tap',
      box: { ymin: 794, xmin: 196, ymax: 882, xmax: 404 },
    },
    {
      id: 'set_save',
      label: 'บันทึกและกลับ',
      category: 'action',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 794, xmin: 586, ymax: 882, xmax: 804 },
      targetSceneId: 'scene_lobby',
    },
  ],
  portrait_sanctuary: [
    {
      id: 'san_reward',
      label: 'รางวัลรายวัน',
      category: 'menu',
      shortcut: 'Y',
      gesture: 'tap',
      box: { ymin: 42, xmin: 46, ymax: 102, xmax: 374 },
    },
    {
      id: 'san_auto',
      label: 'สู้แบบอัตโนมัติ',
      category: 'toggle',
      shortcut: 'X',
      gesture: 'tap',
      box: { ymin: 42, xmin: 626, ymax: 102, xmax: 954 },
    },
    {
      id: 'san_climb',
      label: 'ท้าทายหอคอย',
      category: 'action',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 668, xmin: 96, ymax: 762, xmax: 904 },
    },
    {
      id: 'san_sum1',
      label: 'อัญเชิญ x1',
      category: 'menu',
      shortcut: 'LB',
      gesture: 'tap',
      box: { ymin: 786, xmin: 96, ymax: 860, xmax: 482 },
    },
    {
      id: 'san_sum10',
      label: 'อัญเชิญ x10',
      category: 'action',
      shortcut: 'RB',
      gesture: 'tap',
      box: { ymin: 786, xmin: 518, ymax: 860, xmax: 904 },
    },
    {
      id: 'san_tab_home',
      label: 'หน้าหลัก',
      category: 'tab',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 896, xmin: 32, ymax: 968, xmax: 254 },
    },
    {
      id: 'san_tab_hero',
      label: 'ฮีโร่',
      category: 'tab',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 896, xmin: 268, ymax: 968, xmax: 492 },
    },
    {
      id: 'san_tab_bag',
      label: 'กระเป๋า',
      category: 'tab',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 896, xmin: 508, ymax: 968, xmax: 732 },
    },
    {
      id: 'san_tab_shop',
      label: 'ร้านค้า',
      category: 'tab',
      shortcut: 'NONE',
      gesture: 'tap',
      box: { ymin: 896, xmin: 746, ymax: 968, xmax: 968 },
    },
  ],
};

function cloneButtons(kind: DemoSceneKind): VirtualButton[] {
  return DEMO_SCENE_BUTTONS[kind].map((b) => ({
    ...b,
    box: { ...b.box },
  }));
}

export function createDefaultProfiles(): GameProfile[] {
  const now = Date.now();
  return [
    {
      id: 'profile_aether',
      name: 'Aether Vanguard (ตัวอย่าง RPG)',
      orientation: 'landscape',
      targetWidth: 2400,
      targetHeight: 1080,
      isBuiltIn: true,
      updatedAt: now,
      scenes: [
        {
          id: 'scene_lobby',
          name: 'หน้าหลัก (Lobby)',
          orientation: 'landscape',
          demoKind: 'rpg_lobby',
          backdropUrl: DEMO_ASSETS.lobby,
          defaultFocusId: 'lobby_play',
          buttons: cloneButtons('rpg_lobby'),
        },
        {
          id: 'scene_armory',
          name: 'คลังอุปกรณ์',
          orientation: 'landscape',
          demoKind: 'rpg_armory',
          backdropUrl: DEMO_ASSETS.armory,
          defaultFocusId: 'arm_slot_0',
          buttons: cloneButtons('rpg_armory'),
        },
        {
          id: 'scene_arena',
          name: 'เลือกด่านรบ',
          orientation: 'landscape',
          demoKind: 'rpg_arena',
          backdropUrl: DEMO_ASSETS.arena,
          defaultFocusId: 'arena_stage_2',
          buttons: cloneButtons('rpg_arena'),
        },
        {
          id: 'scene_settings',
          name: 'ตั้งค่าเกม',
          orientation: 'landscape',
          demoKind: 'rpg_settings',
          backdropUrl: DEMO_ASSETS.lobby,
          defaultFocusId: 'set_sfx',
          buttons: cloneButtons('rpg_settings'),
        },
      ],
    },
    {
      id: 'profile_sanctuary',
      name: 'Sky Sanctum (ตัวอย่างแนวตั้ง)',
      orientation: 'portrait',
      targetWidth: 1080,
      targetHeight: 2400,
      isBuiltIn: true,
      updatedAt: now - 60_000,
      scenes: [
        {
          id: 'scene_sanctuary',
          name: 'หอคอยลอยฟ้า',
          orientation: 'portrait',
          demoKind: 'portrait_sanctuary',
          backdropUrl: DEMO_ASSETS.sanctuary,
          defaultFocusId: 'san_climb',
          buttons: cloneButtons('portrait_sanctuary'),
        },
      ],
    },
  ];
}

export interface DemoActionResult {
  nextState: DemoGameState;
  message: string;
  switchSceneId?: string;
}

/**
 * Hit-tests a normalized (0..1000) tap coordinate against the canonical interactive
 * controls of a built-in demo scene. Because this works purely on (x, y) coordinates,
 * pressing A still triggers the real game button even after replacing all overlays
 * with newly AI-scanned bounding boxes!
 */
export function dispatchDemoTap(
  demoKind: DemoSceneKind,
  tapX: number,
  tapY: number,
  state: DemoGameState
): DemoActionResult | null {
  const canonical = DEMO_SCENE_BUTTONS[demoKind];
  const hit = canonical.find(
    (b) => tapX >= b.box.xmin - 12 && tapX <= b.box.xmax + 12 && tapY >= b.box.ymin - 12 && tapY <= b.box.ymax + 12
  );
  if (!hit) return null;

  switch (hit.id) {
    case 'lobby_mail':
      if (state.mailClaimed) {
        return { nextState: state, message: 'ไม่มีจดหมายใหม่ในกล่องข้อความ' };
      }
      return {
        nextState: { ...state, mailClaimed: true, gold: state.gold + 500, gems: state.gems + 60 },
        message: 'รับของรางวัลจดหมายแล้ว (+500 ทอง, +60 เพชร)',
      };
    case 'lobby_quest':
      if (state.questClaimed) {
        return { nextState: state, message: 'รับรางวัลภารกิจประจำวันครบแล้ว' };
      }
      return {
        nextState: { ...state, questClaimed: true, gold: state.gold + 1000 },
        message: 'รับรางวัลภารกิจประจำวันแล้ว (+1,000 ทอง)',
      };
    case 'lobby_settings':
      return { nextState: state, message: 'เปิดหน้าตั้งค่าเกม', switchSceneId: 'scene_settings' };
    case 'lobby_armory':
      return { nextState: state, message: 'เปิดคลังอุปกรณ์', switchSceneId: 'scene_armory' };
    case 'lobby_hero':
      return { nextState: state, message: 'เปิดดูข้อมูลตัวละครหลัก (เลเวล 42)' };
    case 'lobby_shop':
      return { nextState: state, message: 'เปิดร้านค้าเสบียง (ทองคงเหลือ ' + state.gold.toLocaleString() + ')' };
    case 'lobby_guild':
      return { nextState: state, message: 'เปิดหน้าต่างกิลด์' };
    case 'lobby_friends':
      return { nextState: state, message: 'เปิดรายชื่อเพื่อน (ออนไลน์ 6 คน)' };
    case 'lobby_chat':
      return { nextState: state, message: 'เปิดช่องแชทโลก' };
    case 'lobby_stages':
    case 'lobby_play':
      return { nextState: { ...state, battleStarted: false }, message: 'เข้าสู่หน้าเลือกด่านรบ', switchSceneId: 'scene_arena' };

    case 'arm_back':
      return { nextState: state, message: 'กลับสู่หน้าหลัก', switchSceneId: 'scene_lobby' };
    case 'arm_tab_weapon': {
      const firstWeapon = DEMO_ITEMS.find((i) => i.type === 'weapon')!.id;
      return {
        nextState: { ...state, armoryTab: 'weapon', selectedItemId: firstWeapon },
        message: 'สลับหมวดหมู่อาวุธ',
      };
    }
    case 'arm_tab_armor': {
      const firstArmor = DEMO_ITEMS.find((i) => i.type === 'armor')!.id;
      return {
        nextState: { ...state, armoryTab: 'armor', selectedItemId: firstArmor },
        message: 'สลับหมวดหมู่ชุดเกราะ',
      };
    }
    case 'arm_slot_0':
    case 'arm_slot_1':
    case 'arm_slot_2':
    case 'arm_slot_3': {
      const idx = Number(hit.id.slice(-1));
      const list = DEMO_ITEMS.filter((i) => i.type === state.armoryTab);
      const item = list[idx];
      if (!item) return null;
      return {
        nextState: { ...state, selectedItemId: item.id },
        message: `เลือก ${item.name}`,
      };
    }
    case 'arm_upgrade': {
      const item = DEMO_ITEMS.find((i) => i.id === state.selectedItemId);
      if (!item) return null;
      const curLv = state.itemLevels[item.id] ?? item.level;
      const cost = 400 + curLv * 30;
      if (state.gold < cost) {
        return { nextState: state, message: `ทองไม่พอสำหรับอัปเกรด (ต้องการ ${cost.toLocaleString()})` };
      }
      const nextLv = curLv + 1;
      return {
        nextState: {
          ...state,
          gold: state.gold - cost,
          itemLevels: { ...state.itemLevels, [item.id]: nextLv },
        },
        message: `อัปเกรด ${item.name} เป็น Lv.${nextLv} (-${cost.toLocaleString()} ทอง)`,
      };
    }
    case 'arm_equip': {
      const item = DEMO_ITEMS.find((i) => i.id === state.selectedItemId);
      if (!item) return null;
      if (item.type === 'weapon') {
        return {
          nextState: { ...state, equippedWeaponId: item.id },
          message: `สวมใส่ ${item.name} แล้ว`,
        };
      }
      return {
        nextState: { ...state, equippedArmorId: item.id },
        message: `สวมใส่ ${item.name} แล้ว`,
      };
    }

    case 'arena_back':
      return { nextState: { ...state, battleStarted: false }, message: 'กลับสู่หน้าหลัก', switchSceneId: 'scene_lobby' };
    case 'arena_armory':
      return { nextState: { ...state, battleStarted: false }, message: 'เปิดคลังอุปกรณ์', switchSceneId: 'scene_armory' };
    case 'arena_stage_1':
    case 'arena_stage_2':
    case 'arena_stage_3': {
      const stageId = Number(hit.id.slice(-1));
      const stage = DEMO_STAGES.find((s) => s.id === stageId);
      return {
        nextState: { ...state, selectedStage: stageId, battleStarted: false },
        message: `เลือก ${stage?.name ?? `ด่าน ${stageId}`}`,
      };
    }
    case 'arena_squad':
      return { nextState: state, message: 'ทีมปัจจุบัน: อัศวินแนวหน้า · นักธนู · จอมเวท' };
    case 'arena_launch': {
      const stage = DEMO_STAGES.find((s) => s.id === state.selectedStage);
      return {
        nextState: { ...state, battleStarted: !state.battleStarted },
        message: state.battleStarted
          ? 'ยกเลิกการเตรียมเข้าสู่ด่าน'
          : `เริ่มการต่อสู้: ${stage?.name ?? ''}`,
      };
    }

    case 'set_close':
    case 'set_save':
      return { nextState: state, message: 'บันทึกการตั้งค่าแล้ว', switchSceneId: 'scene_lobby' };
    case 'set_sfx':
      return {
        nextState: { ...state, settings: { ...state.settings, sfx: !state.settings.sfx } },
        message: `เสียงเอฟเฟกต์: ${!state.settings.sfx ? 'เปิด' : 'ปิด'}`,
      };
    case 'set_music':
      return {
        nextState: { ...state, settings: { ...state.settings, music: !state.settings.music } },
        message: `เพลงประกอบ: ${!state.settings.music ? 'เปิด' : 'ปิด'}`,
      };
    case 'set_fps':
      return {
        nextState: { ...state, settings: { ...state.settings, fps60: !state.settings.fps60 } },
        message: `เฟรมเรต 60 FPS: ${!state.settings.fps60 ? 'เปิด' : 'ปิด'}`,
      };
    case 'set_autolock':
      return {
        nextState: { ...state, settings: { ...state.settings, autoLock: !state.settings.autoLock } },
        message: `ล็อกเป้าอัตโนมัติ: ${!state.settings.autoLock ? 'เปิด' : 'ปิด'}`,
      };
    case 'set_vib':
      return {
        nextState: { ...state, settings: { ...state.settings, vibration: !state.settings.vibration } },
        message: `การสั่นจอย: ${!state.settings.vibration ? 'เปิด' : 'ปิด'}`,
      };
    case 'set_reset':
      return {
        nextState: {
          ...state,
          settings: { sfx: true, music: true, fps60: true, autoLock: false, vibration: true },
        },
        message: 'คืนค่าตั้งค่าเกมเป็นค่าเริ่มต้นแล้ว',
      };

    case 'san_reward':
      if (state.sanctuaryRewardClaimed) {
        return { nextState: state, message: 'รับรางวัลรายวันของวันนี้แล้ว' };
      }
      return {
        nextState: { ...state, sanctuaryRewardClaimed: true, gems: state.gems + 300 },
        message: 'รับรางวัลรายวัน (+300 เพชร)',
      };
    case 'san_auto':
      return {
        nextState: { ...state, sanctuaryAuto: !state.sanctuaryAuto },
        message: `สู้แบบอัตโนมัติ: ${!state.sanctuaryAuto ? 'เปิด' : 'ปิด'}`,
      };
    case 'san_climb':
      return {
        nextState: { ...state, sanctuaryFloor: state.sanctuaryFloor + 1, gold: state.gold + 600 },
        message: `ผ่านหอคอยชั้นที่ ${state.sanctuaryFloor} แล้ว! (+600 ทอง)`,
      };
    case 'san_sum1':
      return {
        nextState: { ...state, sanctuarySummons: state.sanctuarySummons + 1 },
        message: `อัญเชิญ 1 ครั้ง สำเร็จ (รวม ${state.sanctuarySummons + 1} ครั้ง)`,
      };
    case 'san_sum10':
      return {
        nextState: { ...state, sanctuarySummons: state.sanctuarySummons + 10 },
        message: `อัญเชิญ 10 ครั้ง สำเร็จ (รวม ${state.sanctuarySummons + 10} ครั้ง)`,
      };
    default:
      return { nextState: state, message: `แตะ ${hit.label}` };
  }
}
