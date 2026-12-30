// E2E 测试账号集中登记与校验。
// 每个会改数据的用例占一个独立槽位，每轮重复各用槽位里的一个账号（默认三轮，dayDragUsers、weekViewUsers 十轮）；
// 同一账号池里同一个槽位只能登记给一条测试，撞了会在导入时和 tsc 阶段报错。
import { readFileSync } from 'node:fs'
import type { TestInfo } from '@playwright/test'

export interface E2eUser {
  username: string
  nickname: string
  password: string
}

export type AccountPool =
  | 'calendarUsers'
  | 'agendaUsers'
  | 'calendarEditUsers'
  | 'dayDragUsers'
  | 'dayViewUsers'
  | 'weekViewUsers'
  | 'topsPullUsers'
  | 'holidayMarkUsers'
  | 'installUsers'
  | 'categoryUsers'
  | 'backKeyUsers'
  | 'backKeyBrowserUsers'
  | 'todayUsers'
  | 'festivalUsers'
  | 'prefsUsers'
  | 'otherUsers'
  | 'migrateUsers'
  | 'regenUsers'
  | 'switchAUsers'
  | 'switchBUsers'
  | 'expireAUsers'
  | 'expireBUsers'
  | 'reloginUsers'

// 每个槽位按「角色 × 重复轮数」连续存放；普通账号池每个槽位 3 个账号，
// 节日装扮有些用例一次要 2～3 个账号，每个槽位留 9 个；
// 按住的日子拖动、周视图里点名的几条要用 --repeat-each=10，每个槽位留 10 个账号。
// done-place 用的 todayUsers 槽位 16～23 也要支持 --repeat-each=10：
// 预置 todayUsers 每个槽位只有 3 个，第 4～10 轮从 backKeyBrowserUsers 没用到的
// 前 56 个预置账号借（那个池只用到下标 120 起，前面 0～119 一直空着）。
// 每个槽位预留几轮 repeat-each；不写的按 3 轮算。
const POOL_REPEATS: Partial<Record<AccountPool, number>> = {
  dayDragUsers: 10,
  weekViewUsers: 10,
}

const DONE_PLACE_SLOTS = { first: 16, last: 23 } as const
const DONE_PLACE_EXTRA_REPEATS = 10

/** done-place 第 4～10 轮改用的预置账号下标；不借的话返回 null。 */
function spareIndexForRepeat(
  pool: AccountPool,
  slot: number,
  repeatEachIndex: number,
  roleIndex: number,
): number | null {
  if (
    pool !== 'todayUsers' ||
    roleIndex !== 0 ||
    slot < DONE_PLACE_SLOTS.first ||
    slot > DONE_PLACE_SLOTS.last ||
    repeatEachIndex < 3 ||
    repeatEachIndex >= DONE_PLACE_EXTRA_REPEATS
  ) {
    return null
  }
  return (
    (slot - DONE_PLACE_SLOTS.first) * (DONE_PLACE_EXTRA_REPEATS - 3) +
    (repeatEachIndex - 3)
  )
}

const POOL_STRIDE: Record<AccountPool, number> = {
  calendarUsers: 3,
  agendaUsers: 3,
  calendarEditUsers: 3,
  dayDragUsers: 10,
  dayViewUsers: 3,
  weekViewUsers: 10,
  topsPullUsers: 3,
  holidayMarkUsers: 3,
  installUsers: 3,
  categoryUsers: 3,
  backKeyUsers: 3,
  backKeyBrowserUsers: 3,
  todayUsers: 3,
  festivalUsers: 9,
  prefsUsers: 3,
  otherUsers: 3,
  migrateUsers: 3,
  regenUsers: 3,
  switchAUsers: 3,
  switchBUsers: 3,
  expireAUsers: 3,
  expireBUsers: 3,
  reloginUsers: 3,
}

interface AllocationOwner {
  spec: string
  title: string
}

// 键是「账号池:槽位」。同一个键重复出现时 tsc 会直接报对象字面量重复属性。
export const ACCOUNT_ALLOCATIONS = {
  'calendarUsers:0': { spec: 'calendar-data.spec.ts', title: '1. 日程、截止、全天、跨半夜、每周重复显示和颜色、刷新、换月' },
  'calendarUsers:1': { spec: 'calendar-data.spec.ts', title: '2. 勾完成：只划一次、刷新还在、失败弹回、连点排队、重取不冲掉' },
  'calendarUsers:2': { spec: 'calendar-data.spec.ts', title: '3. 删除三种范围再撤销：完成和单独改过的都回来' },
  'calendarUsers:3': { spec: 'calendar-data.spec.ts', title: '4. 删除失败放回、回应丢了当删好、撤销失败能再点、连着删两条' },
  'calendarUsers:4': { spec: 'calendar-data.spec.ts', title: '5. 没加载出来能重试；换月很快、旧的回应最后才到' },
  'calendarUsers:5': { spec: 'calendar-data.spec.ts', title: '6. 退出换人看不到前一个人的；旧请求拖到后一个人登录后也看不到' },
  'calendarUsers:6': { spec: 'calendar-data.spec.ts', title: '7. 断网时不能勾、不能删、撤销不能点；恢复后能' },
  'calendarUsers:7': { spec: 'calendar-data.spec.ts', title: '8. 左滑斜下 15 度能滑开且卡片不动；安排放得下时按在安排上下拉能收起（触摸）' },
  'calendarUsers:8': { spec: 'calendar-data.spec.ts', title: '9. 跨月过零点：标题 1月、圈在 1 日；翻页中过零点不多翻一个月' },
  'calendarUsers:9': { spec: 'calendar-data.spec.ts', title: '10. 320、360 宽和字号 125% 浅色、夜间都没有横向滚动' },
  'calendarUsers:10': { spec: 'calendar-data.spec.ts', title: '11. 点开今天：09:05 的截止到 09:06 自己变「过期了」' },
  'calendarUsers:11': { spec: 'calendar-data.spec.ts', title: '12. 断网翻月保留已有内容；联网但请求失败一次也不清空别的月份' },
  'calendarUsers:12': { spec: 'calendar-data.spec.ts', title: '13. 回应丢了：删除 404、撤销和勾完成核对后按服务器为准，不说失败' },
  'calendarUsers:13': { spec: 'calendar-data.spec.ts', title: '6. 退出换人看不到前一个人的；旧请求拖到后一个人登录后也看不到' },
  'calendarUsers:14': { spec: 'page-flip.spec.ts', title: '月视图翻页：翻完清掉复印件，翻时点不到、读屏念不到、id 不重复' },
  'calendarUsers:15': { spec: 'page-flip.spec.ts', title: '日视图翻页：翻完清掉复印件，翻时点不到、读屏念不到，停在原来的钟点' },
  'agendaUsers:0': { spec: 'agenda.spec.ts', title: '1. 分段切换进出、页头月份跟着滚、点今天回最上面、加长天数位置不跳' },
  'agendaUsers:1': { spec: 'agenda.spec.ts', title: '2. 换到列表设列表范围，换回月历设回月历范围，不互相盖' },
  'agendaUsers:2': { spec: 'agenda.spec.ts', title: '3. 勾、取消、没存上弹回；昨天跨半夜那条勾的是昨天那一次，到点消失' },
  'agendaUsers:3': { spec: 'agenda.spec.ts', title: '4. 以前没做完的：顺序、30 天上限、展开收起、勾掉留着、换视图再回来收走' },
  'agendaUsers:12': { spec: 'agenda.spec.ts', title: '5.1 存好以后滑到那一天：日期没变不滑、改日期滑过去、90 天后加长再滑' },
  'agendaUsers:13': { spec: 'agenda.spec.ts', title: '5.2 加到以前提示去看看，改日期挪到以前写挪到' },
  'agendaUsers:14': { spec: 'agenda.spec.ts', title: '5.3 存到一年以后提示去看看，点了去月历选中那天' },
  'agendaUsers:5': { spec: 'agenda.spec.ts', title: '6. 删除、撤销；重复的先问范围；提示同时只有一条，换掉后不会偷偷撤销' },
  'agendaUsers:6': { spec: 'agenda.spec.ts', title: '7. 没取到、正在取、一条都没有，各自写什么' },
  'agendaUsers:7': { spec: 'agenda.spec.ts', title: '8. 正在取时用骨架屏，不写「接下来没有安排」「今天没有安排」' },
  'agendaUsers:8': { spec: 'agenda.spec.ts', title: '9. 断网：和月历一样只能看' },
  'agendaUsers:9': { spec: 'agenda.spec.ts', title: '10. 过了北京时间半夜，今天、明天、以前没做完的跟着变，不用刷新' },
  'agendaUsers:10': { spec: 'agenda.spec.ts', title: '11. 点开一天时换到列表收好；按返回键回到上一页，不多不少一条记录' },
  'agendaUsers:11': { spec: 'agenda.spec.ts', title: '12. 320 宽、125% 字号、浅色和夜间：没有横向滚动，长标题会换行' },
  'agendaUsers:15': { spec: 'agenda.spec.ts', title: '14.7 后一段慢时删除再撤销：不提前写没有安排，也不要 365 天' },
  'agendaUsers:16': { spec: 'agenda.spec.ts', title: '16.6 找到远处安排后在今天加一条、再删掉，今天和远处都还在' },
  'agendaUsers:4': { spec: 'agenda.spec.ts', title: '19. 日期在左：日期列、手绘圈、假期荧光笔、换月行和时间写法；勾、点开、左滑、撤销都能用' },
  'todayUsers:0': { spec: 'agenda.spec.ts', title: '20. 日期在左：320 宽、125% 字号、浅色和夜间，日期和安排不重叠不出框' },
  'todayUsers:1': { spec: 'list-style.spec.ts', title: '1. 外观里换列表样子：预览能勾不发请求、选了两边一起变、刷新和换设备还在' },
  'todayUsers:2': { spec: 'list-style.spec.ts', title: '2. 旧数据没有列表样子、值不认识都按卡片显示，别的格子不受影响' },
  'todayUsers:3': { spec: 'list-style.spec.ts', title: '3. 换人登录：甲选日期在左，乙看到默认卡片，甲再登录还是日期在左' },
  'todayUsers:4': { spec: 'list-style.spec.ts', title: '3. 换人登录：甲选日期在左，乙看到默认卡片，甲再登录还是日期在左' },
  'todayUsers:5': { spec: 'list-style.spec.ts', title: '4. 换了列表样子回到列表还停在同一天，展开的不收起，不多取数据' },
  'todayUsers:6': { spec: 'page-flip.spec.ts', title: '翻的时候按返回键、切换视图、过零点，不留下复印件' },
  'todayUsers:7': { spec: 'page-flip.spec.ts', title: '减少动态效果：翻页直接换，不留复印件、不播动画' },
  'todayUsers:8': { spec: 'page-flip.spec.ts', title: '选平移时照旧：月视图和日视图都能滑，不出现复印件' },
  'todayUsers:9': { spec: 'page-flip.spec.ts', title: '翻页途中过零点：落点按开始翻的那天算，往回翻、周视图过周日零点、平移都不多跳' },
  'todayUsers:10': { spec: 'page-flip.spec.ts', title: '翻页途中点今天或日期条原来那天：停掉翻页回到原来那天，并滚到现在' },
  'todayUsers:11': { spec: 'page-flip.spec.ts', title: '翻页跟手：按住往左往右各慢慢拖 20、60、120 像素纸边跟手，拖一点松手弹回，藏着的纸读屏点不到也 Tab 不到' },
  'todayUsers:12': { spec: 'page-flip.spec.ts', title: '藏着的纸做好后日程改了，再翻看到的是新的' },
  'todayUsers:13': { spec: 'page-flip.spec.ts', title: '藏着的纸做好后放假笔迹换了，再翻看到的是新的' },
  'todayUsers:14': { spec: 'page-flip.spec.ts', title: '藏着的纸做好后换了主题，再翻看到的是新的' },
  'todayUsers:15': { spec: 'page-flip.spec.ts', title: '藏着的纸做好后过了零点，再翻看到的是新的' },
  'calendarEditUsers:0': { spec: 'calendar-edit.spec.ts', title: '1. 从右上角 + 三步添加日程：月历马上看到、颜色对、刷新还在' },
  'calendarEditUsers:1': { spec: 'calendar-edit.spec.ts', title: '2. 三个入口：＋ 添加日程、点开一条改、点开一条加' },
  'calendarEditUsers:2': { spec: 'calendar-edit.spec.ts', title: '3. 截止、全天、跨半夜各加一个，点开那天显示对' },
  'calendarEditUsers:3': { spec: 'calendar-edit.spec.ts', title: '4. 每周日程改标题的三种范围' },
  'calendarEditUsers:4': { spec: 'calendar-edit.spec.ts', title: '5. 多选星期几改日期：三种范围的小字和结果' },
  'calendarEditUsers:5': { spec: 'calendar-edit.spec.ts', title: '6. 每月 31 日在 2 月 28 日点开：改标题、改间隔都还是 31 日' },
  'calendarEditUsers:6': { spec: 'calendar-edit.spec.ts', title: '7. 早先单独挪到 23 日的每月 22 日：只把间隔改成每 2 个月也能存，还在 23 日' },
  'calendarEditUsers:7': { spec: 'calendar-edit.spec.ts', title: '8. 重复：每 2 周选两天、到某一天、重复 3 次都能设好并保存' },
  'calendarEditUsers:8': { spec: 'calendar-edit.spec.ts', title: '9. 重复一次都轮不到时不让确定，写清提示' },
  'calendarEditUsers:9': { spec: 'calendar-edit.spec.ts', title: '10. 没存上再点一次、连点两下保存、回应丢了再存：都只多一条' },
  'calendarEditUsers:10': { spec: 'calendar-edit.spec.ts', title: '11. 自己勾了完成再马上改标题：能存上，不报已经变了' },
  'calendarEditUsers:11': { spec: 'calendar-edit.spec.ts', title: '12. 别的手机先改过：报这条安排已经变了，内容还在、保存不能点、关掉再开是新的' },
  'calendarEditUsers:12': { spec: 'calendar-edit.spec.ts', title: '13. 那条已经被删了：提示不能再改，保存不能点' },
  'calendarEditUsers:13': { spec: 'calendar-edit.spec.ts', title: '14. 没存就关的五种关法都要问，什么都没改直接关' },
  'calendarEditUsers:14': { spec: 'calendar-edit.spec.ts', title: '15. 弹窗叠三层时系统返回一层一层关，下面内容和滚动位置都在' },
  'calendarEditUsers:15': { spec: 'calendar-edit.spec.ts', title: '16. 点开一天后去别的页面再回来、刷新：按一次返回就离开' },
  'calendarEditUsers:16': { spec: 'calendar-edit.spec.ts', title: '17. 分类：加日程里新建分类并选中；点取消不影响；改色、删除后月历跟着变' },
  'calendarEditUsers:17': { spec: 'calendar-edit.spec.ts', title: '18. 断网打不开弹窗；开着弹窗时断网内容留着，保存不能点' },
  'calendarEditUsers:18': { spec: 'calendar-edit.spec.ts', title: '19. 320、360 宽和字号 125% 没有横向滚动，浅色和夜间各看一次' },
  'calendarEditUsers:19': { spec: 'calendar-edit.spec.ts', title: '20. 存好后日期改到别的日子，月历翻过去并选中那天' },
  'calendarEditUsers:20': { spec: 'calendar-edit.spec.ts', title: '21. 这次和以后回应丢了、内容没改再存：不重复建新段，新段还是自己的 3 次' },
  'calendarEditUsers:21': { spec: 'calendar-edit.spec.ts', title: '22. 这次和以后回应丢了、用户又改了：对新的一段发全部，只多一条' },
  'calendarEditUsers:22': { spec: 'calendar-edit.spec.ts', title: '23. 改日程弹窗最下面的删除走删除和撤销' },
  'calendarEditUsers:23': { spec: 'calendar-edit.spec.ts', title: '24. 重复弹窗滚轮还在转时点确定，先收下滚轮的值' },
  'calendarEditUsers:24': { spec: 'calendar-edit.spec.ts', title: '25. E50：每次 22 日、12-22 挪到 23 日后只改成每 2 个月、选全部，别的还是 22 日' },
  'calendarEditUsers:25': { spec: 'calendar-edit.spec.ts', title: '26. E55：每年 12 月 28 日、一次挪到次年 1 月 2 日，点开只改标题能存上' },
  'calendarEditUsers:26': { spec: 'calendar-edit.spec.ts', title: '27. E31、E32：挪过日子的每周重复改自定义到某天，星期几按原来那天算' },
  'calendarEditUsers:27': { spec: 'calendar-edit.spec.ts', title: '28. E56：每年一次挪到次年 1 月 2 日，加结束日期仍按 12 月 28 日' },
  'calendarEditUsers:28': { spec: 'calendar-edit.spec.ts', title: '29. 全天开关清成不提醒；日程和截止互切时两边的提醒各留各的，时间不丢' },
  'calendarEditUsers:29': { spec: 'calendar-edit.spec.ts', title: '30. 上次存好了没发到也能接着存（换日期换标题）；放弃后悄悄重取把服务器上有的显示出来' },
  'calendarEditUsers:30': { spec: 'calendar-edit.spec.ts', title: '31. 第 6 节 1：每周二全部回应丢了或没发到，另一台手机改了一次，再存全部要锁住' },
  'calendarEditUsers:31': { spec: 'calendar-edit.spec.ts', title: '32. 第 6 节 2：新建回应丢了，另一台手机挪走写备注要锁住；删掉了就说已经删掉了' },
  'calendarEditUsers:32': { spec: 'calendar-edit.spec.ts', title: '33. 第 6 节 3：点开后另一台手机改了，本地重取过，第一次没发到或直接发到都锁住' },
  'calendarEditUsers:33': { spec: 'calendar-edit.spec.ts', title: '34. 第 6 节 4：重复日程另一台手机单独写备注，本地重取后改标题要锁住，备注还在' },
  'calendarEditUsers:34': { spec: 'calendar-edit.spec.ts', title: '35. 第 6 节 5：只这一次存好了但回应丢了，再点保存选全部要锁住不能算存好' },
  'calendarEditUsers:35': { spec: 'calendar-edit.spec.ts', title: '36. 第 6 节 6：这次和以后没发到，另一台手机改了标题，再存说已经变了不是已经删掉了' },
  'calendarEditUsers:36': { spec: 'calendar-edit.spec.ts', title: '37. 第 6 节 1：月份取数失败后本地是旧的，点开时取回最新的时间和备注，只改标题存这次都还在' },
  'calendarEditUsers:37': { spec: 'calendar-edit.spec.ts', title: '38. 第 6 节 2：删了这次和以后、之后重取失败，再改之前那一次的全部，后面不能回来' },
  'calendarEditUsers:38': { spec: 'calendar-edit.spec.ts', title: '39. 第 6 节 3：删这次回应丢了，另一台手机在别的一次写备注，点开时备注还在也存得上' },
  'calendarEditUsers:39': { spec: 'calendar-edit.spec.ts', title: '40. 第 6 节 4：另一台手机先写备注，A 删了又撤销且重取失败，点开别的一次备注还在' },
  'calendarEditUsers:40': { spec: 'calendar-edit.spec.ts', title: '41. 第 6 节 5：点开第一次选这次和以后，回应丢了再改标题，能接着存上不锁' },
  'calendarEditUsers:41': { spec: 'calendar-edit.spec.ts', title: '42. 第 6 节 6：改回原来的字再存，晚到的上一版会被拒绝，服务器还是原来的字' },
  'calendarEditUsers:42': { spec: 'calendar-edit.spec.ts', title: '43. 第 6 节 7：存全部把日期往前挪一周，没看过月份的备注挪进眼前，重取没回来就点开改标题备注还在' },
  'calendarEditUsers:43': { spec: 'calendar-edit.spec.ts', title: '44. 第 6 节 8：取得慢时先动手，一样能存、不一样锁住、取不到能重试；关了弹窗回来的不再动弹窗' },
  'calendarEditUsers:44': { spec: 'page-flip.spec.ts', title: '翻到一半松手弹回不改日期也不多历史；连滑 4 次停在对的月份' },
  'calendarEditUsers:45': { spec: 'deadline-daily.spec.ts', title: '1. 加一条截止：开关和每天提醒弹窗、取消和下滑不改、关了再开还在、改日期和重复跟着变、切换不串、保存再打开不用展开更多选项' },
  'calendarEditUsers:46': { spec: 'deadline-daily.spec.ts', title: '2. 重复截止：小字跟着变，「改成每天提醒」要再点保存才存' },
  'calendarEditUsers:47': { spec: 'deadline-daily.spec.ts', title: '3. 重复截止只改这一次：每天提醒留在原处，没动它的别清掉' },
  'calendarEditUsers:48': { spec: 'deadline-daily.spec.ts', title: '4. 每天提醒的截止：断网重发和删除撤销后都留得住' },
  'calendarEditUsers:49': { spec: 'deadline-daily.spec.ts', title: '5. 新弹窗 320 宽、125% 字号、夜间、键盘高度下按钮够得到，读屏和返回键照旧' },
  'calendarEditUsers:50': { spec: 'deadline-daily.spec.ts', title: '每天提醒里「微信里会看到」照用户写的文字显示，不再多加开头' },
  'dayDragUsers:0': { spec: 'day-drag.spec.ts', title: '1. 不重复的日程、截止、全天、跨半夜：界面、接口、刷新以后' },
  'dayDragUsers:1': { spec: 'day-drag.spec.ts', title: '2a. 重复的每天和每周多选：挪到本来就有同一条的那天' },
  'dayDragUsers:2': { spec: 'day-drag.spec.ts', title: '3. 挪到以前的日子、没展开就松手、展开时幽灵按时间插进去' },
  'dayDragUsers:3': { spec: 'day-drag.spec.ts', title: '4. 停在边上翻两个月再放下' },
  'dayDragUsers:4': { spec: 'day-drag.spec.ts', title: '5a. 撤销：日期、勾、单次改动还原' },
  'dayDragUsers:5': { spec: 'day-drag.spec.ts', title: '6. 出错：已经删了、日期在别处改过、只是别的变了' },
  'dayDragUsers:6': { spec: 'day-drag.spec.ts', title: '7. 回应丢了核对算成功；真的没存上挪回原来那天；不重复挪' },
  'dayDragUsers:7': { spec: 'day-drag.spec.ts', title: '8. 还在存的时候点撤销：等存完再撤，按顺序来' },
  'dayDragUsers:8': { spec: 'day-drag.spec.ts', title: '9. 不挪的几种：放回原来、日历外、没动、Esc、打断、切后台、断网、翻月回来' },
  'dayDragUsers:9': { spec: 'day-drag.spec.ts', title: '10. 返回键：拖着只取消拖动；放下以后返回次数和点开一天一样' },
  'dayDragUsers:10': { spec: 'day-drag.spec.ts', title: '11. 旧手势照旧：左滑、下拉、滚动、翻月、点开改、勾选框；左滑开着拿不起来' },
  'dayDragUsers:11': { spec: 'day-drag.spec.ts', title: '12. 断网不写 data-event 拿不起来；读屏播报；节日装扮能拖；导航上沿窄条不算日历' },
  'dayDragUsers:12': { spec: 'day-drag.spec.ts', title: '13. 320 宽、125% 字号、减少动态效果也能拖' },
  'dayDragUsers:13': { spec: 'day-drag.spec.ts', title: '14a. 拖完马上勾、马上删：排在拖动后面按顺序来' },
  'dayDragUsers:14': { spec: 'day-drag.spec.ts', title: '15. 拖着时按系统返回：展开着也只取消拖动，之后返回次数照旧' },
  'dayDragUsers:15': { spec: 'day-drag.spec.ts', title: '16. 同一天有两条同一个安排：拖的是按到的那一次，各种标记和落点都只标它' },
  'dayDragUsers:16': { spec: 'day-drag.spec.ts', title: '17. 刚切到月视图就拖着翻月：翻之前先补上前后两个月，翻的过程不是空的' },
  'dayDragUsers:17': { spec: 'day-drag.spec.ts', title: '18. 拖着时切到别的视图：先取消拖动，切回月视图没有残留' },
  'dayDragUsers:18': { spec: 'day-drag.spec.ts', title: '19. 拖起来以后各种取消再松手：不点开改日程、不勾选、不发请求；返回次数照旧' },
  'dayDragUsers:19': { spec: 'day-drag.spec.ts', title: '20. 放下和反复开关以后：不冒出改日程、不勾选，小纸片不越积越多' },
  'dayDragUsers:20': { spec: 'day-drag.spec.ts', title: '21. 拖完放下 100 毫秒内点那天就收起；松手那下不点东西' },
  'dayDragUsers:21': { spec: 'day-drag.spec.ts', title: '22. 撤销提示条盖着最下一行时还能把日程拖过去，放完还能撤销' },
  'categoryUsers:0': { spec: 'categories.spec.ts', title: '从「我的」功能格子进入：8 个预设顺序、颜色、「其他」最后，右上角返回' },
  'categoryUsers:1': { spec: 'categories.spec.ts', title: '新增分类排在「其他」前面，刷新还在；改名、改颜色刷新还在' },
  'categoryUsers:2': { spec: 'categories.spec.ts', title: '名字校验：空的、只有空格、重名、10 和 11 个字、输入法不吞字不提前报错；颜色重复只提醒' },
  'categoryUsers:3': { spec: 'categories.spec.ts', title: '删除：确认写清数量和去向；重复日程只算 1 个；没有安排写「里面没有安排。」；先留着不删；删后「其他」变多' },
  'categoryUsers:4': { spec: 'categories.spec.ts', title: '「其他」改过名：没有删除按钮、还在最后、删别的分类时写新名字' },
  'categoryUsers:5': { spec: 'categories.spec.ts', title: '没存上保留内容并提示，再点保存只多一个' },
  'categoryUsers:6': { spec: 'categories.spec.ts', title: '服务器存好了但回应丢了：再存被说重名时先取列表，同名同颜色就是刚才存的' },
  'categoryUsers:7': { spec: 'categories.spec.ts', title: '连点两下「保存」只发一个请求，只多一个分类' },
  'categoryUsers:8': { spec: 'categories.spec.ts', title: '服务器说重名（另一台手机刚加的）时输入框显示一样的提示' },
  'categoryUsers:9': { spec: 'categories.spec.ts', title: '有没存的内容就关：取消、下滑、点遮罩、Esc 都先问；改分类问「改的不要了？」' },
  'categoryUsers:10': { spec: 'categories.spec.ts', title: '没改过直接关：取消、Esc、点遮罩、下滑都不问' },
  'categoryUsers:11': { spec: 'categories.spec.ts', title: '加载中骨架屏、加载失败提示条加「重试」能恢复' },
  'categoryUsers:12': { spec: 'categories.spec.ts', title: '断网时提示、不能点「+」也不能点每一行；恢复后又能点' },
  'categoryUsers:13': { spec: 'categories.spec.ts', title: '320、360、390 宽和字号 125% 不横向滚动，浅色和夜间各看一次；键盘方向键选颜色；弹窗内容能滚、底部按钮可见' },
  'categoryUsers:16': { spec: 'categories.spec.ts', title: '删除收到 404 也当作删好了：第一次回应丢了，再点「删掉」关弹窗并刷新列表' },
  'categoryUsers:17': { spec: 'categories.spec.ts', title: '改的分类已在别的手机删掉：提示条、保存不能点，关掉不问「改的不要了？」，列表重新取' },
  'categoryUsers:18': { spec: 'categories.spec.ts', title: '满 30 个：提示条直接写服务器回的「分类最多 30 个」' },
  'categoryUsers:19': { spec: 'categories.spec.ts', title: '新建回应丢了：取消关弹窗后悄悄重新取列表，多出来的不自动删' },
  'categoryUsers:20': { spec: 'categories.spec.ts', title: '新建回应丢了换颜色再存：颜色不同的不当成刚才存的，列表悄悄刷新；多出来的不自动删' },
  'categoryUsers:21': { spec: 'categories.spec.ts', title: '新建回应丢了之后改名再存：两笔都在，列表都显示' },
  'categoryUsers:22': { spec: 'categories.spec.ts', title: '「刚才存进去的」不认打开弹窗前就有的：先报错再重名仍不认' },
  'categoryUsers:23': { spec: 'categories.spec.ts', title: '第一次就被说重名不算出过错：再点保存还是重名，不认别人的分类' },
  'categoryUsers:24': { spec: 'categories.spec.ts', title: '名字有错滚到看不见的地方：点保存滚到红字并把焦点放回输入框' },
  'categoryUsers:25': { spec: 'categories.spec.ts', title: '保存失败的提示条在滚下去以后也滚回看得见的地方' },
  'categoryUsers:26': { spec: 'categories.spec.ts', title: '断网时「保存」「删掉」不能点，写的内容留着，恢复后能接着存' },
  'categoryUsers:27': { spec: 'categories.spec.ts', title: '存好以后悄悄重新取数量，别的分类的变化也会显示' },
  'categoryUsers:28': { spec: 'categories.spec.ts', title: '保存卡住 20 秒：当作网络断开，提示没存上，内容还在' },
  'categoryUsers:29': { spec: 'categories.spec.ts', title: '改名回应丢了再取消：关掉弹窗时悄悄重取，列表变成服务器上的样子' },
  'categoryUsers:50': { spec: 'categories.spec.ts', title: '删除回应丢了再「先留着」：关掉确认时悄悄重取，列表变成服务器上的样子' },
  'categoryUsers:37': { spec: 'categories.spec.ts', title: '打开弹窗先取列表卡 6 秒：点保存后 3 秒内新建请求已经发出，用页面已有的列表' },
  'categoryUsers:14': { spec: 'categories.spec.ts', title: '换人登录后看不到前一个人的分类' },
  'categoryUsers:15': { spec: 'categories.spec.ts', title: '换人登录后看不到前一个人的分类' },
  'backKeyUsers:30': { spec: 'back-key.spec.ts', title: '单层新分类按返回：没写直接关；写了先问，再按返回只关上层，反复按不离开页面' },
  'backKeyUsers:31': { spec: 'back-key.spec.ts', title: '弹窗上再开弹窗：改分类→删掉确认按返回只关上面，下面的内容和滚动位置都在' },
  'backKeyUsers:32': { spec: 'back-key.spec.ts', title: '正在保存时按返回不关弹窗，写的内容留着，记录补回；存好后再按一次返回才离开' },
  'backKeyUsers:36': { spec: 'back-key.spec.ts', title: '正在删除时按返回不关删除确认，删完后返回记录不积压' },
  'backKeyUsers:33': { spec: 'back-key.spec.ts', title: '很快地开、关、再开；连按两次返回不会离开页面，之后一次返回才离开' },
  'backKeyUsers:34': { spec: 'back-key.spec.ts', title: '开着弹窗按前进、刷新都不出错；刷新后按一次返回就正常离开' },
  'backKeyUsers:38': { spec: 'back-key.spec.ts', title: '按返回后弹窗还开着时按前进：不关上面的询问，也不重开下面的弹窗' },
  'backKeyUsers:35': { spec: 'back-key.spec.ts', title: '按钮或下滑关掉后按前进不会重开弹窗；用按钮开关五次后按一次返回就回上一页' },
  'backKeyBrowserUsers:40': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 没写字按 2 次返回回到「我的」' },
  'backKeyBrowserUsers:41': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 写了字按 1 次返回：不离开分类页、字还在' },
  'backKeyBrowserUsers:42': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 写了字按 2 次返回：不离开分类页、字还在' },
  'backKeyBrowserUsers:43': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 写了字按 3 次返回：不离开分类页、字还在' },
  'backKeyBrowserUsers:44': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 写了字按 4 次返回：不离开分类页、字还在' },
  'backKeyBrowserUsers:45': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 写了字按 5 次返回：不离开分类页、字还在' },
  'backKeyBrowserUsers:46': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 写了字按 6 次返回：不离开分类页、字还在' },
  'backKeyBrowserUsers:47': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 正在保存时按 3 次返回弹窗还在' },
  'backKeyBrowserUsers:48': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 按返回关掉弹窗后点一下屏幕再按返回，回到「我的」' },
  'backKeyBrowserUsers:49': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 用「取消」关掉弹窗后按 1 次返回，回到「我的」' },
  'backKeyBrowserUsers:51': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 按过返回后碰一下屏幕，记录又补满 6 条' },
  'backKeyBrowserUsers:50': { spec: 'back-key-browser.spec.ts', title: '完整 Chromium 点开一天再进年历：返回回月历，再返回才离开日历' },
  'todayUsers:16': { spec: 'done-place.spec.ts', title: '1. 收成一行：勾了等 1.3 秒再挪；展开时再做完按时间顺序；取消最后一个那一行消失；全做完只剩一行' },
  'todayUsers:17': { spec: 'done-place.spec.ts', title: '2. 1.3 秒里又勾一个：重新等，最后一起挪；又取消：不挪；没存上：弹回没做完，留在上面' },
  'todayUsers:18': { spec: 'done-place.spec.ts', title: '3. 勾了以后重新拿一次列表不会提前跳；别的设备改的、手动刷新直接按新的放' },
  'todayUsers:19': { spec: 'done-place.spec.ts', title: '4. 时间到了，手指正按着列表、正在左滑、弹窗开着：先不挪，松手、收回、关掉以后再挪' },
  'todayUsers:20': { spec: 'done-place.spec.ts', title: '5. 焦点在被收起来的那一行上：移到「做完的 N 个」，有 aria-expanded，键盘能展开' },
  'todayUsers:21': { spec: 'done-place.spec.ts', title: '6. 重复日程同一天出现、跨夜、同名、同一时间：key 不撞，顺序和原来一样' },
  'todayUsers:22': { spec: 'done-place.spec.ts', title: '7. 留在原处和现在一样不等不动没动画；减少动态效果时直接换' },
  'todayUsers:23': { spec: 'done-place.spec.ts', title: '8. 离开页面、切后台、换天：没到点的计时器要清掉，换天直接按新的放' },
  'todayUsers:24': { spec: 'appearance-levels.spec.ts', title: '1. 外观第二级七行，三个第三级能进、能改、刷新还在、返回对，系统返回一级一级退' },
  'todayUsers:25': { spec: 'appearance-levels.spec.ts', title: '2. 外观三级：320 宽、125% 字号、夜间不出格；无障碍检查' },
  'todayUsers:26': { spec: 'appearance-levels.spec.ts', title: '3. 设置在第三级里改了，回今天页马上按新的放' },
  'todayUsers:30': { spec: 'today.spec.ts', title: '1. 没有安排：日期带小字、太阳空状态、只有 +，没有刷新按钮' },
  'todayUsers:31': { spec: 'today.spec.ts', title: '2. 今天的顺序：昨天跨半夜最前、全天、按钟点；勾的是昨天那一次，到点消失；截止写今天截止或过期了' },
  'todayUsers:32': { spec: 'today.spec.ts', title: '3. 以前没做完的：只找 30 天、近的在前、超过 3 条先露 2 条；勾了留着，刷新和离开页面才收走' },
  'todayUsers:33': { spec: 'today.spec.ts', title: '4. 加、改、删、撤销；加到或挪到别的日子提示去看看，点了去列表滑到那一天；以前的日子去月历选中；按返回一次回今天页' },
  'todayUsers:34': { spec: 'today.spec.ts', title: '5. 今天页勾了去日历也是勾的；没存上两边都弹回' },
  'todayUsers:35': { spec: 'today.spec.ts', title: '6. 正在取只放一个骨架屏、+ 照常；没取到写提示条和重试，不写今天很轻松；已经有内容时安静刷新失败不打扰' },
  'todayUsers:36': { spec: 'today.spec.ts', title: '6. 正在取只放一个骨架屏、+ 照常；没取到写提示条和重试，不写今天很轻松；已经有内容时安静刷新失败不打扰' },
  'todayUsers:38': { spec: 'today.spec.ts', title: '6. 正在取只放一个骨架屏、+ 照常；没取到写提示条和重试，不写今天很轻松；已经有内容时安静刷新失败不打扰' },
  'todayUsers:39': { spec: 'today.spec.ts', title: '7. 断网能看不能改；恢复联网安静刷新' },
  'todayUsers:40': { spec: 'today.spec.ts', title: '8. 过半夜自动换天，日期小字和两块内容跟着换' },
  'todayUsers:41': { spec: 'today.spec.ts', title: '9. 和日历来回切用同一个仓库；每进一次页面同一段只取一次' },
  'todayUsers:42': { spec: 'today.spec.ts', title: '10. 换用户登录后不露出前一个人的安排' },
  'todayUsers:43': { spec: 'today.spec.ts', title: '10. 换用户登录后不露出前一个人的安排' },
  'todayUsers:44': { spec: 'today.spec.ts', title: '11. 320 宽、125% 字号、超长标题没有横向滚动；减少动态效果照常使用' },
  'todayUsers:45': { spec: 'today.spec.ts', title: '12. 节日装扮今天页照常：卡片上有堆积，每一行都点得到' },
  'todayUsers:46': { spec: 'today.spec.ts', title: '13. 再进今天页、日历页同一段各悄悄取一次，分类同批；慢时先显示已有的，取回来再换' },
  'todayUsers:47': { spec: 'today.spec.ts', title: '14. 从日历切回今天页不闪骨架屏，先显示已有的；慢刷新失败也不打扰' },
  'todayUsers:48': { spec: 'today.spec.ts', title: '15. 今天没有安排时，切回今天页马上写今天很轻松，不闪骨架屏' },
  'todayUsers:49': { spec: 'today.spec.ts', title: '16. 第一次打开还没取完就切到日历再切回来，还是骨架屏，不能写今天很轻松' },
  'todayUsers:50': { spec: 'today.spec.ts', title: '17. 取过以后断网再切回来，照常显示已有内容，不出安排没加载出来' },
  'todayUsers:51': { spec: 'today.spec.ts', title: '18. 甲看过退出，乙登录先看到骨架屏，不露甲的安排' },
  'todayUsers:52': { spec: 'today.spec.ts', title: '18. 甲看过退出，乙登录先看到骨架屏，不露甲的安排' },
  'todayUsers:53': { spec: 'today.spec.ts', title: '19. 过了月底零点，新月份没取过还是骨架屏；取回来才显示' },
  'todayUsers:54': { spec: 'today.spec.ts', title: '20. 农历代码没下载到，安排的行照常显示；小字失败不弹提示条，联网和切回前台各再试一次' },
  'todayUsers:55': { spec: 'today.spec.ts', title: '21. 核对先发后回、换段取数后发先回：没合并的 1 月不记取过，跨到 1 月 1 日先骨架屏再显示安排' },
  'todayUsers:56': { spec: 'deadline-daily.spec.ts', title: '6. 今天页：每天提醒的截止排在今天后面、去重、首页只多一个请求、勾了留着刷新收走、取消勾选改日期删除撤销马上对' },
  'todayUsers:57': { spec: 'deadline-daily.spec.ts', title: '7. 今天页：daily=1 拿不到今天照常显示；断网看上次看过的' },
  'todayUsers:58': { spec: 'deadline-daily.spec.ts', title: '8. 今天页：过零点换天，到了截止那天和平常的截止一样；换时区重算' },
  'categoryUsers:32': { spec: 'page-flip.spec.ts', title: '新翻法：趁闲着拍好后左右滑，翻时画布亮起、翻完收掉，只剩一份能点的日子' },
  'categoryUsers:33': { spec: 'page-flip.spec.ts', title: '新翻法：换主题后重拍，画布里的颜色是新的' },
  'categoryUsers:34': { spec: 'page-flip.spec.ts', title: '新翻法：加一条日程后重拍，画布里的内容是新的' },
  'categoryUsers:35': { spec: 'page-flip.spec.ts', title: '新翻法：换日期在左后回到月历，等拍好后还是用画布翻' },
  'categoryUsers:36': { spec: 'page-flip.spec.ts', title: '新翻法：刚改完马上就翻，还没拍好也翻得动、不露出旧内容' },
  'categoryUsers:38': { spec: 'page-flip.spec.ts', title: '新翻法：翻到一半松手退回、连翻三页、翻到一半点今天，最后月份对、画布收掉、能点开一天' },
  'categoryUsers:39': { spec: 'page-flip.spec.ts', title: '新翻法：画布上下文丢了自动用复印件，页面不空白、控制台没有报错' },
  'categoryUsers:40': { spec: 'page-flip.spec.ts', title: '新翻法：减少动态效果时不用画布' },
  'categoryUsers:41': { spec: 'page-flip.spec.ts', title: '新翻法：320 和 412 宽、125% 字号，翻起来第一帧和不翻时对得上' },
  'categoryUsers:42': { spec: 'page-flip.spec.ts', title: '新翻法：来回翻 30 次以后画布、复印件、离屏图个数不增加' },
  'categoryUsers:43': { spec: 'page-flip.spec.ts', title: '苹果上用复印件翻页，不会去拍图' },
  'categoryUsers:44': { spec: 'day-view.spec.ts', title: '日视图：拍好后翻一天，翻完能点开安排' },
  'categoryUsers:45': { spec: 'week-view.spec.ts', title: '周视图：拍好后翻一周，翻完能点开安排' },
  'categoryUsers:30': { spec: 'page-flip.spec.ts', title: '按下就备好纸但不露出来：点日期照常打开不翻页不多历史' },
  'categoryUsers:31': { spec: 'page-flip.spec.ts', title: '按住不动一会儿再拖：第一帧纸就跟着手指走' },
  'festivalUsers:0': { spec: 'festival.spec.ts', title: '平常日子不请求节日代码；12月19日、20日、26日、27日的边界' },
  'festivalUsers:1': { spec: 'festival.spec.ts', title: '三个位置都在对的地方；今天、日历、我的之间切换不重挂顶上一串，帽子跟着标题；登录页、别的设置页没有' },
  'festivalUsers:2': { spec: 'festival.spec.ts', title: '开着页面过零点：12月31日到1月1日旗子翻过去、放一阵、不拆掉重挂，今天页日期跟着变，并记下年份' },
  'festivalUsers:13': { spec: 'festival.spec.ts', title: '选了过元旦一辈子：别的日子用 newYear(今年)，12月30日到1月3日换成带翻面的那一套' },
  'festivalUsers:3': { spec: 'festival.spec.ts', title: '1月3日到4日自己收掉，页面上一个 .hd-fest 都不剩' },
  'festivalUsers:4': { spec: 'festival.spec.ts', title: '元旦没看零点：1月1日第一次打开放一遍；再打开不放；换浏览器同账号不放；换账号会放' },
  'festivalUsers:5': { spec: 'festival.spec.ts', title: '外观 → 节日装扮：位置、图标、自己打扮、副标题、每项设置、关掉马上全没' },
  'festivalUsers:6': { spec: 'festival.spec.ts', title: '设置没存上弹回去并提示；断网时开关和选项不能点' },
  'festivalUsers:7': { spec: 'festival.spec.ts', title: '便利贴后面两个彩蛋：一辈子、换一个、恢复正常、关着时选了顺便打开；焦点留在这一块里，露出变高时往下让' },
  'festivalUsers:18': { spec: 'festival.spec.ts', title: '选了节日以后两个文字按钮：读屏名字不变、只有它们带大于号图标，390 和 320 宽都不换行不横向滚动、高不小于 44' },
  'festivalUsers:8': { spec: 'festival.spec.ts', title: '单身狗保护计划：启动、退出、2月14日没有情人节装扮、选情人节一辈子按一辈子的来' },
  'festivalUsers:14': { spec: 'festival.spec.ts', title: '没存上弹回时焦点留在彩蛋这一块：选一辈子（总开关开、关）、恢复正常、保护计划启动和退出' },
  'festivalUsers:15': { spec: 'festival.spec.ts', title: '弹回之前用户自己把焦点移到别处，不抢回来' },
  'festivalUsers:16': { spec: 'festival.spec.ts', title: '节日装扮设置页卡片的「恢复正常」「退出」存好后，焦点落到第一个开关' },
  'festivalUsers:9': { spec: 'festival.spec.ts', title: '加载失败页面照常用；加载完成时页面已经离开或节日已经换了，不能再挂上去' },
  'festivalUsers:10': { spec: 'festival.spec.ts', title: '减少动态效果：节日装扮里没有东西在动' },
  'festivalUsers:11': { spec: 'festival.spec.ts', title: '装扮在的时候：今天页、日历页的按钮都点得到，日历翻月、点开一天、打开加日程；320 宽 125% 字号不横向滚动' },
  'festivalUsers:12': { spec: 'festival.spec.ts', title: '换人登录换成新的人的节日设置' },
  'festivalUsers:17': { spec: 'festival.spec.ts', title: '圣诞装扮开着：日历翻月、点开一天收起、进年历点月份回来、按返回，每步都停稳、不横向滚动，最后今天页还有装扮' },
  'festivalUsers:19': { spec: 'festival.spec.ts', title: '堆积：换页清空、从头一个一个落，彩纸快速来回 6 次也不突然冒出一堆' },
  'festivalUsers:22': { spec: 'festival.spec.ts', title: '堆积：换页清空、从头一个一个落，下雪快速来回 6 次也不突然冒出一堆' },
  'festivalUsers:20': { spec: 'festival.spec.ts', title: '堆积：切到后台再回来不清空，数目不变少，接着落' },
  'festivalUsers:21': { spec: 'festival.spec.ts', title: '堆积：减少动态效果时切过去和卡片一起出现，没有东西在动' },
  'prefsUsers:0': { spec: 'prefs.spec.ts', title: '换人登录：甲改过、不刷新直接退出，乙登录看到默认值且不替乙保存' },
  'otherUsers:0': { spec: 'prefs.spec.ts', title: '换人登录：甲改过、不刷新直接退出，乙登录看到默认值且不替乙保存' },
  'prefsUsers:1': { spec: 'prefs.spec.ts', title: '真服务器：甲改的设置乙登录后全部一致，首屏颜色不闪' },
  'migrateUsers:0': { spec: 'prefs.spec.ts', title: '搬一次：浏览器旧颜色搬到服务器；换没存过的人登录是默认颜色' },
  'otherUsers:1': { spec: 'prefs.spec.ts', title: '搬一次：浏览器旧颜色搬到服务器；换没存过的人登录是默认颜色' },
  'migrateUsers:1': { spec: 'prefs.spec.ts', title: '重现一：搬一次失败后甲不刷新退出，乙登录不会拿到旧颜色也不替乙保存' },
  'migrateUsers:4': { spec: 'prefs.spec.ts', title: '重现一：搬一次失败后甲不刷新退出，乙登录不会拿到旧颜色也不替乙保存' },
  'regenUsers:0': { spec: 'prefs.spec.ts', title: '重新生成恢复码时关弹窗又退出：仍显示 8 个新码，能用新码重设密码' },
  'switchAUsers:0': { spec: 'prefs.spec.ts', title: '换人登录（退出）：甲卡住的重新生成回应到乙登录后才到，乙看不到新码、Cookie 还在且能存设置' },
  'switchBUsers:0': { spec: 'prefs.spec.ts', title: '换人登录（退出）：甲卡住的重新生成回应到乙登录后才到，乙看不到新码、Cookie 还在且能存设置' },
  'expireAUsers:0': { spec: 'prefs.spec.ts', title: '换人登录（登录过期）：甲卡住的 401 回应（带删 Cookie 那一行）到乙登录后才到，乙看不到新码、Cookie 还在且能存设置' },
  'expireBUsers:0': { spec: 'prefs.spec.ts', title: '换人登录（登录过期）：甲卡住的 401 回应（带删 Cookie 那一行）到乙登录后才到，乙看不到新码、Cookie 还在且能存设置' },
  'reloginUsers:0': { spec: 'prefs.spec.ts', title: '同一个人重新登录：甲退出后自己再登录，卡住的重新生成回应到了仍显示 8 个新码' },
  'prefsUsers:2': { spec: 'prefs.spec.ts', title: '消息提醒页弹窗开着时按浏览器返回先关弹窗，再返回离开；到外观页存颜色失败，提示条要出现在屏幕里' },
  'migrateUsers:2': { spec: 'prefs.spec.ts', title: '重现二：搬一次失败后甲改绿存成功再退出，乙登录仍是默认值也不替乙保存' },
  'migrateUsers:5': { spec: 'prefs.spec.ts', title: '重现二：搬一次失败后甲改绿存成功再退出，乙登录仍是默认值也不替乙保存' },
  'prefsUsers:3': { spec: 'prefs.spec.ts', title: '外观：弹窗里选了两边一起变，换月小样能换月，示例打卡能划掉' },
  'prefsUsers:4': { spec: 'prefs.spec.ts', title: '消息提醒：右边文字、改时间、截止 3 天、取消与下滑不存、开关确认、全部关掉再打开' },
  'prefsUsers:5': { spec: 'prefs.spec.ts', title: '自己写：插入、40 字、拦词、用回原来的、清空、写好了以后取消不存' },
  'prefsUsers:6': { spec: 'prefs.spec.ts', title: '存失败：颜色、开关、文字都弹回来并提示；断网时禁用、箭头收起' },
  'prefsUsers:7': { spec: 'prefs.spec.ts', title: '加载失败能重试；360 宽和 125% 字号浅色、夜间都不横向溢出' },
  'prefsUsers:8': { spec: 'prefs.spec.ts', title: '换人后甲的请求迟到 401 不会把乙踢回登录页' },
  'migrateUsers:6': { spec: 'prefs.spec.ts', title: '换人后甲的请求迟到 401 不会把乙踢回登录页' },
  'prefsUsers:9': { spec: 'prefs.spec.ts', title: '同一次登录里的请求返回 401 仍然回登录页并提示登录已过期' },
  'prefsUsers:10': { spec: 'prefs.spec.ts', title: '退出登录的请求不会被自己中断：退出后 Cookie 清掉，旧会话失效' },
  'prefsUsers:11': { spec: 'prefs.spec.ts', title: '弹窗里存常用时间失败：弹窗开着显示行内提示，关掉弹窗后才弹提示条' },
  'prefsUsers:12': { spec: 'prefs.spec.ts', title: '弹窗里存常用时间失败：换了或重开弹窗都不显示红字，关掉弹窗后提示条才出现并留在屏幕里' },
  'migrateUsers:3': { spec: 'prefs.spec.ts', title: '登录过期时也写标记：搬失败后甲真过期，不刷新换乙登录是默认值且没替乙保存' },
  'migrateUsers:7': { spec: 'prefs.spec.ts', title: '登录过期时也写标记：搬失败后甲真过期，不刷新换乙登录是默认值且没替乙保存' },
  'prefsUsers:13': { spec: 'prefs.spec.ts', title: '时区悄悄存：登录后和切回来时只改时区、别的设置不变、断网不发、没存上不打扰' },
  'prefsUsers:14': { spec: 'prefs.spec.ts', title: '旧浏览器没有 Intl.Segmenter：首页照常打开，「自己写」能写能存' },
  'prefsUsers:15': { spec: 'prefs.spec.ts', title: '自己写输入：组字不吞字、粘贴不切表情、{备注} 不被吃掉' },
  'prefsUsers:16': { spec: 'prefs.spec.ts', title: '自己写换行：回车换行、示例跟着换、5 行上限、粘贴 6 行、输入法回车、保存刷新、320 宽键盘' },
  'migrateUsers:8': { spec: 'prefs.spec.ts', title: '开头写在框里：日程课程各改各的、删掉改成别的清空、旧文字自动补、插入按钮各自对' },
  'migrateUsers:9': { spec: 'prefs.spec.ts', title: '日程和课程分开存：改一个不动另一个；存到一半断网再打开都不丢' },
  'dayViewUsers:0': { spec: 'day-view.spec.ts', title: '1. 日视图：标题小字、日期条、跨半夜、并排、全天截止' },
  'dayViewUsers:1': { spec: 'day-view.spec.ts', title: '2. 日视图换天：按钮模式箭头换天，左右滑只拖画布绝不换天' },
  'dayViewUsers:2': { spec: 'day-view.spec.ts', title: '3. 日视图换天：翻页模式没到头不换天，到头才换' },
  'dayViewUsers:3': { spec: 'day-view.spec.ts', title: '4. 日视图换天：平移模式；日期条点一天、左右滑换一周' },
  'dayViewUsers:4': { spec: 'day-view.spec.ts', title: '5. 点空白冒框再点打开，开始时间是那半个钟头，23:30 到第二天 00:30' },
  'dayViewUsers:5': { spec: 'day-view.spec.ts', title: '6. 点空白添加后改到别的日子，存好日视图换到那一天' },
  'dayViewUsers:6': { spec: 'day-view.spec.ts', title: '7. 跨半夜在第二天勾，请求发给开始那天；点开改也是开始那天' },
  'dayViewUsers:7': { spec: 'day-view.spec.ts', title: '8. 现在的线每分钟更新，过零点换到新的一天' },
  'dayViewUsers:8': { spec: 'day-view.spec.ts', title: '9. 一条都看不见时下面还有几个，点了滚过去' },
  'dayViewUsers:9': { spec: 'day-view.spec.ts', title: '10. 放大一档后重新打开还在，勾一条只重画现在那一页' },
  'dayViewUsers:10': { spec: 'day-view.spec.ts', title: '11. 没取到、断网、空的一天各自写什么' },
  'dayViewUsers:11': { spec: 'day-view.spec.ts', title: '12. 320 宽、125% 字号、浅色和夜间没有页面横向滚动' },
  'dayViewUsers:12': { spec: 'day-view.spec.ts', title: '13. 外观：翻页效果改名，日视图换天三档，存服务器' },
  'dayViewUsers:13': { spec: 'day-view.spec.ts', title: '14. 会话：从设置回来还在原来那天，过零点回来也不出错' },
  'dayViewUsers:14': { spec: 'day-view.spec.ts', title: '15. 当地时区不是北京时间：今天、现在按手机当地时间，过当地零点换天' },
  'dayViewUsers:15': { spec: 'day-view.spec.ts', title: '16. 流畅：勾一条只重新渲染那一条所在的那一页，拖画布不重画页' },
  'dayViewUsers:16': { spec: 'day-view.spec.ts', title: '17. 换到日视图按整月取正在看的那天前后各一周，换回月视图换回月范围' },
  'weekViewUsers:0': { spec: 'week-view.spec.ts', title: '1. 日视图色块第三行：分类 · 备注，换行变空格、太长截断、没备注只写分类' },
  'weekViewUsers:1': { spec: 'week-view.spec.ts', title: '2. 周视图：页头、周一开头、日期条色条最多两条和 +2，点日期或 +2 去日视图再按返回回到同一周同一钟点' },
  'weekViewUsers:2': { spec: 'week-view.spec.ts', title: '3. 周视图：正好两条并排、三条及以上画竖线、只挨着的不算，点竖线去日视图再返回' },
  'weekViewUsers:3': { spec: 'week-view.spec.ts', title: '4. 周视图：点色块打开改日程改标题，不能勾、勾了划掉，跨半夜两天打开都是开始那天' },
  'weekViewUsers:4': { spec: 'week-view.spec.ts', title: '5. 周视图：左右滑换一周跟翻页效果不跟日视图换天；换到别的周选中周一，回到本周选中今天' },
  'weekViewUsers:5': { spec: 'week-view.spec.ts', title: '6. 周视图：今天的线和别的日子的线，每分钟更新，别的周没有线' },
  'weekViewUsers:6': { spec: 'week-view.spec.ts', title: '7. 当地时间：周视图的今天、现在、这一周按手机当地时间，过当地零点换天' },
  'weekViewUsers:7': { spec: 'week-view.spec.ts', title: '8. 夏令时春季那天：周视图画布仍是 0:00 到 24:00' },
  'weekViewUsers:8': { spec: 'week-view.spec.ts', title: '9. 夏令时秋季那天：周视图画布仍是 0:00 到 24:00' },
  'weekViewUsers:9': { spec: 'week-view.spec.ts', title: '10. 周视图：过周日零点自动换到下一周，今天和现在跟着变' },
  'weekViewUsers:10': { spec: 'week-view.spec.ts', title: '11. 记住的视图：周视图过了零点、过了周日回到原来那一周' },
  'weekViewUsers:11': { spec: 'week-view.spec.ts', title: '12. 周视图：空的一周、没取到、断网各自写什么' },
  'weekViewUsers:12': { spec: 'week-view.spec.ts', title: '13. 周视图：取数范围是看的那一周前后各一周所在的月份，换视图换范围已有的不闪，换周跟着换，周日月来回切换' },
  'weekViewUsers:13': { spec: 'week-view.spec.ts', title: '14. 周视图：320 宽、125% 字号、浅色和夜间没有页面横向滚动' },
  'weekViewUsers:14': { spec: 'week-view.spec.ts', title: '15. 周视图：放大缩小和翻页时不重新渲染，改一条只重新渲染它所在的那几天' },
  'topsPullUsers:0': { spec: 'tops-pull.spec.ts', title: '1. 日视图最上面 0、1、3 条：折叠和短横线、右边写的字' },
  'topsPullUsers:1': { spec: 'tops-pull.spec.ts', title: '2. 日视图 8 条：拖到一半和两头、轻点收放、键盘、拖完不点到底下、放大和滚到现在照旧' },
  'topsPullUsers:2': { spec: 'tops-pull.spec.ts', title: '3. 周视图：全露、+2 的条数、拖和点、日周分开记、重开还在' },
  'topsPullUsers:3': { spec: 'tops-pull.spec.ts', title: '4. 记住拉到哪：换天换周都在，坏值当没存过，全露和没存过分开' },
  'topsPullUsers:4': { spec: 'tops-pull.spec.ts', title: '5. 存不了的时候这次打开期间照样管用' },
  'topsPullUsers:5': { spec: 'tops-pull.spec.ts', title: '6. 现在的线：别的日子灰线同一钟点没有圆点，翻回今天墨色，读屏不念现在' },
  'topsPullUsers:6': { spec: 'tops-pull.spec.ts', title: '7. 当地时区换了以后现在的线跟着变' },
  'topsPullUsers:7': { spec: 'tops-pull.spec.ts', title: '8. 拖短横线不翻页不改日程，勾选、点开和上下还有几个照旧能用' },
  'topsPullUsers:8': { spec: 'tops-pull.spec.ts', title: '9. 320 宽、125% 字号、浅色和夜间没有横向滚动；翻书的复印件里短横线和线都在，翻完清干净' },
  'topsPullUsers:9': { spec: 'tops-pull.spec.ts', title: '10. 125% 字号 320 宽三条截止：第一次就露三条，点最后一条正中间打开改日程' },
  'topsPullUsers:10': { spec: 'tops-pull.spec.ts', title: '11. 字号从 100% 改到 125% 不刷新：还是露三条；拉过的高度不变' },
  'holidayMarkUsers:0': { spec: 'holiday-mark.spec.ts', title: '1. 设置页：默认宽笔绿、两行、小样和读屏文字，刚进来没有重涂' },
  'holidayMarkUsers:1': { spec: 'holiday-mark.spec.ts', title: '2. 换画法或颜色：小样重新涂，第二行等第一行涂完' },
  'holidayMarkUsers:2': { spec: 'holiday-mark.spec.ts', title: '3. 连着快点几次：最后停在最后选的那个，服务器也是最后的' },
  'holidayMarkUsers:3': { spec: 'holiday-mark.spec.ts', title: '4. 没存上：变回原来的并提示，小样也重新涂' },
  'holidayMarkUsers:4': { spec: 'holiday-mark.spec.ts', title: '5. 断网：顶部断网条，画法和颜色两行都不能选' },
  'holidayMarkUsers:5': { spec: 'holiday-mark.spec.ts', title: '6. 减少动态效果：换了直接变，没有动画' },
  'holidayMarkUsers:6': { spec: 'holiday-mark.spec.ts', title: '7. 日历：选细笔和蓝色后月、日、周、列表日期在左都变，日历里不重新涂' },
  'holidayMarkUsers:7': { spec: 'holiday-mark.spec.ts', title: '8. 年历：只跟着换颜色，已经画好的小月历也会重画' },
  'holidayMarkUsers:8': { spec: 'holiday-mark.spec.ts', title: '9. 重新打开、换一个上下文登录还在' },
  'holidayMarkUsers:9': { spec: 'holiday-mark.spec.ts', title: '10. 320 宽、125% 字号、浅色和夜间没有横向滚动' },
  'holidayMarkUsers:10': { spec: 'holiday-mark.spec.ts', title: '11. 默认值：月、日、周视图的放假画法、颜色和笔迹都和原来一样' },
  'installUsers:0': { spec: 'install.spec.ts', title: '1. 安卓能弹安装框：文字、同意成功、取消不显示成功、按钮不能再用、安装事件只弹一次' },
  'installUsers:1': { spec: 'install.spec.ts', title: '2. 安卓不能弹、iPhone 和电脑：每句文字、切换单选、不是自己的手机不出现主按钮' },
  'installUsers:2': { spec: 'install.spec.ts', title: '3. 卡片出现和「不用了」：桌面/微信/从桌面打开不出现，重开和换账号都没有，存不了时本次打开不出' },
  'installUsers:3': { spec: 'install.spec.ts', title: '3. 卡片出现和「不用了」：桌面/微信/从桌面打开不出现，重开和换账号都没有，存不了时本次打开不出' },
  'installUsers:4': { spec: 'install.spec.ts', title: '4. 卡片：首屏立刻出现不被顶开，有警告条时排在它后面，装好后不再出现' },
  'installUsers:5': { spec: 'install.spec.ts', title: '5. 外观最后一行、返回键、断网照样能打开、今天页不下载步骤那一页的代码' },
  'installUsers:6': { spec: 'install.spec.ts', title: '6. 320 宽、125% 字号、浅色和夜间没有横向滚动，字不被切' },

  'backKeyBrowserUsers:0': { spec: 'period-settings.spec.ts', title: '花期设置：每一样改了刷新还在，没碰过的天数不存 28、5' },
  'backKeyBrowserUsers:1': { spec: 'period-settings.spec.ts', title: '花期设置：关掉再打开，记录还在' },
  'backKeyBrowserUsers:2': { spec: 'period-settings.spec.ts', title: '统计 P9：平均 28、最短 28、最长 29' },
  'backKeyBrowserUsers:3': { spec: 'period-settings.spec.ts', title: '统计 P13：没有平均每次几天' },
  'backKeyBrowserUsers:4': { spec: 'period-settings.spec.ts', title: '统计 P16：用实际的 28、5' },
  'backKeyBrowserUsers:5': { spec: 'period-settings.spec.ts', title: '统计：补记、改、重叠被拦、删除再撤销' },
  'backKeyBrowserUsers:6': { spec: 'period-settings.spec.ts', title: '统计：一次都没有时的样子' },
  'backKeyBrowserUsers:7': { spec: 'period-settings.spec.ts', title: '统计：不规律提示' },
  'backKeyBrowserUsers:8': { spec: 'period-settings.spec.ts', title: '断网时花期设置不能改' },
  'backKeyBrowserUsers:9': { spec: 'period-settings.spec.ts', title: '花期设置和统计：320、412 宽和 125% 字号不横向滚动' },
  'backKeyBrowserUsers:10': { spec: 'period-settings.spec.ts', title: '没点进花期页面时没有 /api/period 请求' },
  'backKeyBrowserUsers:11': { spec: 'period-settings.spec.ts', title: '断网时统计只能看不能点' },
  'backKeyBrowserUsers:12': { spec: 'period-settings.spec.ts', title: '补记和别的日子的日期框：今天能选、明天以后不能选且读屏说得出' },
  'backKeyBrowserUsers:13': { spec: 'prefs.spec.ts', title: '自己写：只改提醒开关保留文字；用回原来的能清掉已存的文字' },
  'categoryUsers:51': { spec: 'flower-calendar.spec.ts', title: '第一次填三样：失败保留、再点不存两条、成功后预测出来' },
  'categoryUsers:52': { spec: 'flower-calendar.spec.ts', title: '先不填、经期外记流量问是来了吗、来了撤销走了' },
  'categoryUsers:53': { spec: 'flower-calendar.spec.ts', title: '第 11 天起三个按钮、还没走当天不再问、过零点再问和备注存回原来那天' },
  'categoryUsers:54': { spec: 'flower-calendar.spec.ts', title: '不规律、不足 3 个周期和 P1：不显示估算只显示提示' },
  'categoryUsers:55': { spec: 'flower-calendar.spec.ts', title: 'P9 月历涂色：经期、流量圆点、预计虚线、易孕期、排卵日和免责声明' },
  'categoryUsers:56': { spec: 'flower-calendar.spec.ts', title: '跨周跨月跨年涂色、点标题换月后颜色已经在、点今天回本月' },
  'categoryUsers:57': { spec: 'flower-calendar.spec.ts', title: '切换动画、减少动态效果、返回键、连切 10 次只退一次、三个按钮位置一致' },
  'categoryUsers:58': { spec: 'flower-calendar.spec.ts', title: '从统计设置返回还在花期、换标签回普通、关掉用花期没有按钮、没点小花不请求' },
  'categoryUsers:59': { spec: 'flower-calendar.spec.ts', title: '加载中不显示先填三样、没加载出来重试、断网能看不能点、没存上变回来、宽度字号不横向滚动' },
  'categoryUsers:70': { spec: 'flower-day.spec.ts', title: '花期展开、左右滑换一天、点同周别的日子、返回四步顺序、上下让开和滚动位置不变' },
  'categoryUsers:71': { spec: 'flower-day.spec.ts', title: '今天卡片和下面两边同步；从展开的那天点月经来了日期先放那一天、存好一起更新且卡片不关' },
  'categoryUsers:72': { spec: 'flower-day.spec.ts', title: '打着备注时收起、换一天、切回普通、离开页面：字都存到原来那一天' },
  'categoryUsers:73': { spec: 'flower-day.spec.ts', title: '展开时换月备注存到原来那天；没到的日子只写提示' },
  'categoryUsers:74': { spec: 'flower-day.spec.ts', title: '普通日历小花在哪几天写死、没有可读文字、关两个开关没有也不请求' },
  'categoryUsers:75': { spec: 'flower-day.spec.ts', title: '翻页的图拍过以后小花才到，翻过去也要有' },
  'categoryUsers:76': { spec: 'flower-day.spec.ts', title: '点点小花只出现一次、换账号重新算；320 和 412 宽、字最大不出屏也不挡今天和加号' },
  'categoryUsers:77': { spec: 'flower-day.spec.ts', title: '点点小花只出现一次、换账号重新算；320 和 412 宽、字最大不出屏也不挡今天和加号' },
  'categoryUsers:78': { spec: 'flower-day.spec.ts', title: '没存上的备注：断网换天切回草稿还在，联网存回原来那天；跨零点也存回原来那天' },
  'categoryUsers:79': { spec: 'flower-day.spec.ts', title: '没存上的备注：同一天两处看到同一份草稿；换账号后草稿清掉' },
  'categoryUsers:80': { spec: 'flower-day.spec.ts', title: '第一次填三样：两个天数存上了但回应丢了，表单关掉后马上按填的天数预测' },
  'categoryUsers:81': { spec: 'flower-day.spec.ts', title: '相邻两个月每日记录趁空闲先取好，不挡翻页，断网不取' },
  'categoryUsers:82': { spec: 'flower-day.spec.ts', title: '普通日历翻到别的月，进花期先看同一个月，切回来还在那个月' },
  'categoryUsers:83': { spec: 'flower-day.spec.ts', title: '没存上的备注：同一天两处看到同一份草稿；换账号后草稿清掉' },
  'categoryUsers:84': { spec: 'flower-day.spec.ts', title: '花期往下滚一段再点开一天收回：回到点开前的滚动位置' },
  'categoryUsers:85': { spec: 'flower-day.spec.ts', title: '备注回应丢了写没存上：焦点、切回这一天、回前台各重存一次后消掉' },
  'categoryUsers:86': { spec: 'flower-calendar.spec.ts', title: '第一次填三样的日期框：今天能选、明天以后不能选且读屏说得出' },
  'categoryUsers:87': { spec: 'flower-day.spec.ts', title: '自动重存前先看服务器：另一台设备改过，不盖掉；自己改字才存' },
  'categoryUsers:88': { spec: 'flower-day.spec.ts', title: '退出花期后备注自己存：回普通日历或去我的页联网都存回原来那天' },
  'categoryUsers:89': { spec: 'flower-day.spec.ts', title: '没有没存上的备注时联网和回前台不发任何月经请求' },
  'categoryUsers:90': { spec: 'flower-day.spec.ts', title: '日子固定：跨周换天和月底最后一行、月初第一行，收起再点开三次都能打开' },
} as const satisfies Record<string, AllocationOwner>

const ownerBySlotKey = new Map<string, AllocationOwner>();
// 拆开的测试和原测试串行跑，先后共用一个账号；这里登记共用的测试名。
const SERIAL_SHARED_OWNERS: Record<string, AllocationOwner[]> = {
  'dayDragUsers:1': [
    {
      spec: 'day-drag.spec.ts',
      title: '2b. 重复的单独改过标题和勾过：挪到本来就有同一条的那天',
    },
  ],
  'dayDragUsers:13': [
    {
      spec: 'day-drag.spec.ts',
      title: '14b. 拖完马上点开改；同一条连着拖两次按顺序来',
    },
  ],
  'dayDragUsers:4': [
    {
      spec: 'day-drag.spec.ts',
      title: '5b. 又挪一条提示换新的；撤销只撤最近一次',
    },
    {
      spec: 'day-drag.spec.ts',
      title: '5c. 撤销没存上留在新日子，刷新后还在',
    },
  ],
};
const sharedOwnersBySlotKey = new Map<string, AllocationOwner[]>();
const slotsByTest = new Map<string, Map<AccountPool, number[]>>();

function testKey(spec: string, title: string): string {
  return `${spec}\u0000${title}`
}

for (const [key, owner] of Object.entries(ACCOUNT_ALLOCATIONS)) {
  const [pool, slotText] = key.split(':')
  const slot = Number(slotText)
  ownerBySlotKey.set(key, owner)
  const test = testKey(owner.spec, owner.title)
  let byPool = slotsByTest.get(test)
  if (!byPool) {
    byPool = new Map<AccountPool, number[]>()
    slotsByTest.set(test, byPool)
  }
  const list = byPool.get(pool as AccountPool) ?? []
  list.push(slot)
  byPool.set(pool as AccountPool, list)
}
for (const [key, owners] of Object.entries(SERIAL_SHARED_OWNERS)) {
  const [pool, slotText] = key.split(':')
  const slot = Number(slotText)
  sharedOwnersBySlotKey.set(key, owners)
  for (const owner of owners) {
    const test = testKey(owner.spec, owner.title)
    let byPool = slotsByTest.get(test)
    if (!byPool) {
      byPool = new Map<AccountPool, number[]>()
      slotsByTest.set(test, byPool)
    }
    const list = byPool.get(pool as AccountPool) ?? []
    list.push(slot)
    byPool.set(pool as AccountPool, list)
  }
}
for (const byPool of slotsByTest.values()) {
  for (const list of byPool.values()) list.sort((a, b) => a - b)
}

function currentSpec(testInfo: TestInfo): string {
  return testInfo.file.split(/[\\/]/).pop() ?? ''
}

function describeOwner(owner: AllocationOwner | undefined): string {
  if (!owner) return ''
  return `「${owner.title}」（${owner.spec}）`
}

/** 校验当前测试确实登记了这个账号槽位；撞号时直接报出两条测试。 */
export function resolveAccountSlot(
  testInfo: TestInfo,
  pool: AccountPool,
  requestedSlot: number,
): number {
  const spec = currentSpec(testInfo)
  const title = testInfo.title
  const key = `${pool}:${requestedSlot}`
  const owner = ownerBySlotKey.get(key)
  const shared = sharedOwnersBySlotKey.get(key) ?? []
  const allocated = slotsByTest.get(testKey(spec, title))?.get(pool)
  if (allocated?.includes(requestedSlot)) {
    const matches = (candidate: AllocationOwner): boolean =>
      candidate.spec === spec && candidate.title === title
    const allowed =
      (owner !== undefined && matches(owner)) || shared.some(matches)
    if (!allowed) {
      throw new Error(
        `账号冲突：测试「${title}」（${spec}）用了 ${pool} 槽位 ${requestedSlot}，` +
          `但这个槽位登记给了${describeOwner(owner)}。请到 tests/e2e/accounts.ts 改开。`,
      )
    }
    return requestedSlot
  }
  if (owner || shared.length > 0) {
    throw new Error(
      `账号冲突：测试「${title}」（${spec}）想用 ${pool} 槽位 ${requestedSlot}，` +
        `但这个槽位已经分给${describeOwner(owner)}。请到 tests/e2e/accounts.ts 登记新槽位。`,
    )
  }
  throw new Error(
    `测试「${title}」（${spec}）没有在 tests/e2e/accounts.ts 登记 ${pool} 槽位 ${requestedSlot}。`,
  )
}

/** 取当前测试在某个账号池里登记的槽位列表（按槽位号排序）。 */
export function allocatedSlotsForTest(
  testInfo: TestInfo,
  pool: AccountPool,
): number[] {
  const spec = currentSpec(testInfo)
  const slots = slotsByTest.get(testKey(spec, testInfo.title))?.get(pool)
  if (!slots || slots.length === 0) {
    throw new Error(
      `测试「${testInfo.title}」（${spec}）没有在 tests/e2e/accounts.ts 登记 ${pool} 账号。`,
    )
  }
  return slots
}

function accountIndex(
  pool: AccountPool,
  slot: number,
  repeatEachIndex: number,
  roleIndex: number,
): number {
  const stride = POOL_STRIDE[pool]
  const repeats = POOL_REPEATS[pool] ?? 3
  const maxRole = stride / repeats;
  if (roleIndex < 0 || roleIndex >= maxRole) {
    throw new Error(`账号池 ${pool} 每个槽位最多 ${maxRole} 个角色，传了 ${roleIndex}`)
  }
  if (repeatEachIndex < 0 || repeatEachIndex >= repeats) {
    throw new Error(
      `账号槽位只预留了 ${repeats} 轮重复（repeat-each=${repeats}），收到 repeatEachIndex=${repeatEachIndex}`,
    )
  }
  return slot * stride + roleIndex * repeats + repeatEachIndex
}

const infoCache = new Map<string, Record<string, unknown>>();

function infoForTest(testInfo: TestInfo): Record<string, unknown> {
  const dir = testInfo.project.name.includes('webkit') ? 'webkit' : 'chromium'
  const path = `.wrangler/e2e/${dir}/test-info.json`
  const cached = infoCache.get(path)
  if (cached) return cached
  const info = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  infoCache.set(path, info)
  return info
}

/** 按「当前测试 + 账号池 + 槽位 + 第几轮重复」取账号。 */
export function accountAt(
  testInfo: TestInfo,
  pool: AccountPool,
  requestedSlot: number,
  roleIndex = 0,
): E2eUser {
  const slot = resolveAccountSlot(testInfo, pool, requestedSlot)
  const users = infoForTest(testInfo)[pool]
  if (!Array.isArray(users)) {
    throw new Error(`test-info.json 里缺少预置账号池 ${pool}`)
  }
  const spareIndex = spareIndexForRepeat(
    pool,
    slot,
    testInfo.repeatEachIndex,
    roleIndex,
  )
  if (spareIndex !== null) {
    const spare = infoForTest(testInfo).backKeyBrowserUsers
    if (!Array.isArray(spare)) {
      throw new Error('test-info.json 里缺少预置账号池 backKeyBrowserUsers')
    }
    const user = (spare as E2eUser[])[spareIndex]
    if (!user) {
      throw new Error(
        `预置账号不够：todayUsers 槽位 ${slot} 第 ${
          testInfo.repeatEachIndex + 1
        } 轮借不到 spare 账号（下标 ${spareIndex}）`,
      )
    }
    return user
  }
  const index = accountIndex(pool, slot, testInfo.repeatEachIndex, roleIndex)
  const user = (users as E2eUser[])[index]
  if (!user) {
    throw new Error(
      `预置账号不够：${pool} 槽位 ${slot}（下标 ${index}）不存在，请在 scripts/e2e-server.mjs 加账号`,
    )
  }
  return user
}

/** 一个测试同一槽位下要多个角色账号时用（例如节日装扮换账号）。 */
export function accountsAt(
  testInfo: TestInfo,
  pool: AccountPool,
  requestedSlot: number,
  count: number,
): E2eUser[] {
  resolveAccountSlot(testInfo, pool, requestedSlot)
  return Array.from({ length: count }, (_, roleIndex) =>
    accountAt(testInfo, pool, requestedSlot, roleIndex),
  )
}

/** 按当前测试登记的槽位顺序取第 roleIndex 个账号（同一测试占多个槽位时用）。 */
export function accountForTest(
  testInfo: TestInfo,
  pool: AccountPool,
  roleIndex = 0,
): E2eUser {
  const slots = allocatedSlotsForTest(testInfo, pool)
  const slot = slots[roleIndex]
  if (slot === undefined) {
    throw new Error(
      `测试「${testInfo.title}」在 ${pool} 只登记了 ${slots.length} 个槽位，取不到第 ${roleIndex + 1} 个`,
    )
  }
  return accountAt(testInfo, pool, slot)
}
