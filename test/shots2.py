import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width':915,'height':412}, has_touch=True, is_mobile=True)
        errs=[]
        pg.on('console', lambda m: errs.append(m.type+': '+m.text) if m.type=='error' else None)
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(4000)
        await pg.evaluate("__game.SAVE().settings.tut=true; __game.newRun('practice',{level:2, watch:true, env:'midday'})")
        for i,(cam,t) in enumerate([('chase',5500),('helmet',1500),('boat',1500),('side',1500),('drone',1500),('tower',1500),('end',1500)]):
            await pg.evaluate(f"__game.SAVE().settings.cam='{cam}'")
            await pg.wait_for_timeout(t)
            await pg.screenshot(path=f'/tmp/c_{i}_{cam}.png')
        print(await pg.evaluate("JSON.stringify({st:__game.state, ph:__game.sim.phase, done:__game.sim.done, ev:__game.sim.ev, t:__game.sim.t})"))
        print('\n'.join(errs))
        await b.close()
asyncio.run(main())
