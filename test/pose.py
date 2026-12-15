import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width':915,'height':412}, has_touch=True, is_mobile=True)
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(3000)
        await pg.evaluate("const S=__game.SAVE().settings; S.tut=true; S.camDist=0.55; S.cam='chase'; __game.newRun('practice',{level:0, watch:true, env:'midday'})")
        i=0
        for t in [5.0,0.35,0.35,0.35,0.35,0.35]:
            await pg.evaluate(f"__game.ff({t})"); await pg.wait_for_timeout(400)
            await pg.screenshot(path=f'/tmp/p_{i}.png'); i+=1
        await pg.evaluate("__game.SAVE().settings.cam='side'"); 
        for t in [0.5,0.4,0.4]:
            await pg.evaluate(f"__game.ff({t})"); await pg.wait_for_timeout(900); await pg.screenshot(path=f'/tmp/p_{i}.png'); i+=1
        await pg.evaluate("__game.SAVE().settings.cam='helmet'"); await pg.evaluate("__game.ff(0.3)"); await pg.wait_for_timeout(1200); await pg.screenshot(path=f'/tmp/p_{i}.png')
        await b.close()
asyncio.run(main())
