// Playwright callers that need the tail, including the single-action baseline build.
export async function jumpToLatest(page){
 const button=page.locator('.scroll-latest');
 const resume=button.filter({hasText:'回到上次位置'});
 if(await resume.isVisible()){
  await resume.click();
  await resume.waitFor({state:'hidden'});
 }
 if(await button.isEnabled())await button.click();
 await page.locator('.scroll-latest:disabled').waitFor({state:'attached'});
}
