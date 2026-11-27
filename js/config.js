// 全局配置：规则数值集中放在这里，方便协作者调整
window.CONFIG = {
  SIGNUP_BONUS: 50,          // 注册赠送积分（赠送积分不可提现）
  POINTS_PER_YUAN: 10,       // 1 元 = 10 积分
  INVITE_BATCH: 5,           // 每邀请 5 人
  INVITE_REWARD: 100,        //   奖励 100 积分（视为赠送积分）
  ABANDON_PENALTY: 20,       // 接单未完成扣 20 积分
  BAN_STRIKES: 3,            // 短期内未完成次数达到该值即封禁
  BAN_WINDOW_DAYS: 7,        // “短期”的天数
  REPORTS_TO_REMOVE: 3,      // 被不同用户举报次数达到该值，帖子下架、发布者封禁
  MIN_REWARD: 5,
  EMAIL_RE: /^[A-Za-z0-9._%+-]+@(stu\.)?pku\.edu\.cn$/i,

  GATES: ['东门', '南门', '西门', '西南门', '东南门', '小东门'],
  BUILDINGS: [
    '28楼', '29楼', '30楼', '31楼', '32楼', '33楼', '34楼', '35楼', '36楼',
    '37楼', '38楼', '39楼', '40楼', '41楼', '42楼', '43楼', '44楼', '45楼',
    '45甲楼', '46楼', '47楼', '48楼', '畅春园', '畅春新园', '万柳'
  ],
  MAX_FLOOR: 8,

  TASK_TYPES: {
    1: { name: '校门 → 宿舍门口', short: '送到门口', sameFloor: true },
    2: { name: '校门 → 宿舍楼下', short: '送到楼下', sameFloor: false },
    3: { name: '宿舍楼下 → 宿舍门口', short: '楼下取上楼', sameFloor: true }
  }
};
