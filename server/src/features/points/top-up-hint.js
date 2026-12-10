/** 积分不够时告诉用户去哪补：接入通行证时到通行证购买或兑换；本站账号模式只能由管理员调账。 */
export function topUpHint(passConfig) {
  return passConfig ? '到 Haowu 通行证购买或兑换积分' : '联系管理员补充积分';
}
