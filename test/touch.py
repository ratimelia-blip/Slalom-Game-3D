import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width':915,'height':412}, has_touch=True, is_mobile=True)
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(3000)
        print('coarse', await pg.evaluate("matchMedia('(pointer: coarse)').matches"))
        await pg.evaluate("__game.SAVE().settings.tut=true; __game.newRun('practice',{level:0})")
        await pg.wait_for_timeout(500)
        z0 = await pg.evaluate("__game.sim.s.z")
        await pg.mouse.move(400,250); await pg.mouse.down(); await pg.mouse.move(460,250, steps=5)
        await pg.wait_for_timeout(1500)
        z1 = await pg.evaluate("__game.sim.s.z"); await pg.mouse.up()
        print('stick: z', round(z0,2), '->', round(z1,2), 'joy visible on', await pg.evaluate("document.querySelector('#joy').classList.contains('on')"))
        await pg.evaluate("__game.SAVE().settings.controls='zones'; __game.newRun('practice',{level:0})"); await pg.wait_for_timeout(400)
        await pg.mouse.move(100,250); await pg.mouse.down(); await pg.wait_for_timeout(1500)
        z2 = await pg.evaluate("__game.sim.s.z"); await pg.mouse.up()
        print('zones left: z ->', round(z2,2))
        # pause via button, resume
        await pg.click('#pauseBtn'); await pg.wait_for_timeout(300); t1 = await pg.evaluate("__game.sim.t"); await pg.wait_for_timeout(800); t2 = await pg.evaluate("__game.sim.t")
        print('paused state', await pg.evaluate("__game.state"), 'time frozen', t1==t2)
        await pg.click('#pRes'); await pg.wait_for_timeout(300); print('resumed', await pg.evaluate("__game.state"))
        await pg.set_viewport_size({'width':412,'height':915}); await pg.wait_for_timeout(500)
        print('portrait overlay', await pg.evaluate("getComputedStyle(document.querySelector('#rotate')).display"))
        print('errors', errs or 'none')
        await b.close()
asyncio.run(main())
