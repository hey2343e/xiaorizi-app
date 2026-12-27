// 「怎么拿 SendKey」七步的文字、黄框位置和截图键名（截图本身打开弹窗后才加载）。
export type GuideImageKey =
  | 'sendkey1'
  | 'sendkey2'
  | 'sendkey3'
  | 'sendkey4'
  | 'sendkey5'
  | 'sendkey6'

export const GUIDE_STEPS: {
  title: string
  subtitle: string
  imageKey?: GuideImageKey
  box?: [number, number, number, number]
  alt?: string
}[] = [
  {
    title: '微信里搜「方糖」，点进去',
    subtitle: '再点底部的「服务入口」',
    imageKey: 'sendkey1',
    box: [12.5, 93.6, 28.5, 6],
    alt: '「方糖」公众号的聊天页，底部左边是「服务入口」',
  },
  {
    title: '长按网页上的二维码',
    subtitle: '点「前往图中包含的公众号」，别点「搜一搜」',
    imageKey: 'sendkey2',
    box: [24, 62, 52, 30],
    alt: 'Server酱 的首页，中间有一张二维码，写着「长按上方二维码识别」',
  },
  {
    title: '关注「方糖Connect」',
    subtitle: '点绿色的「关注服务号」。以后提醒就是它发的',
    imageKey: 'sendkey3',
    box: [3.5, 25.4, 93, 6.2],
    alt: '「方糖Connect」的资料页，有一个绿色按钮「关注服务号」',
  },
  {
    title: '点它发来的「点此继续」',
    subtitle: '那条写着「微信已确认」',
    imageKey: 'sendkey4',
    box: [17, 26.6, 63.5, 6.2],
    alt: '「方糖Connect」发来「微信已确认」，手机端那行有蓝色的「点此继续，10 秒获得 SendKey」',
  },
  {
    title: '点「新用户注册」',
    subtitle: '以前用过的，点「老用户登录」',
    imageKey: 'sendkey5',
    box: [9, 47.6, 82, 12.8],
    alt: '网页上有两个按钮，上面蓝色的是「新用户注册」，下面是「老用户登录」',
  },
  {
    title: '点蓝色的「复制 SendKey」',
    subtitle: '它也会在聊天里发给你，长按就能复制',
    imageKey: 'sendkey6',
    box: [57.5, 31, 33.5, 5.6],
    alt: '注册好的页面，SendKey 右边有蓝色按钮「复制 SendKey」',
  },
  {
    title: '关掉「消息免打扰」',
    subtitle: '不关就没有声音。在「方糖Connect」里点右上角的小人，再点「…」，进「设置」关',
  },
]
