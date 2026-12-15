import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width':915,'height':412}, has_touch=True, is_mobile=True)
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(3000)
        await pg.evaluate("const S=__game.SAVE().settings; S.tut=true; S.cam='drone'; __game.newRun('practice',{level:8, watch:true, env:'sunset'})")
        await pg.evaluate("__game.ff(17)"); await pg.wait_for_timeout(1200); await pg.screenshot(path='/tmp/e1.png')
        await pg.evaluate("__game.SAVE().settings.cam='chase'"); await pg.evaluate("__game.ff(0.5)"); await pg.wait_for_timeout(1200); await pg.screenshot(path='/tmp/e2.png')
        print(await pg.evaluate("JSON.stringify({ph:__game.sim.phase, done:__game.sim.done, off:__game.sim.off})"), errs or 'no errors')
        await b.close()
asyncio.run(main())
