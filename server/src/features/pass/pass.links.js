/** 前端用到的通行证地址：账号中心、购买积分。没接入通行证时为 null。 */
export function passLinks(pass) {
  return pass ? { centerUrl: `${pass.url}/`, shopUrl: `${pass.url}/#shop` } : null;
}
