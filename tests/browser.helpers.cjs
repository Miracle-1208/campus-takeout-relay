// Existing workflows dismiss the public notice just as a returning visitor would.
async function dismissAnnouncement(page) {
  const notice = page.locator("#launch-announcement[open]");
  if (await notice.isVisible()) await notice.getByRole("button", { name: "知道了", exact: true }).click();
}
async function visit(page, url, options) {
  const response = await page.goto(url, options);
  await dismissAnnouncement(page);
  return response;
}
async function reload(page, options) {
  const response = await page.reload(options);
  await dismissAnnouncement(page);
  return response;
}
module.exports = { visit, reload };
