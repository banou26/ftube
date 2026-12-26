light(); clean(); fresh()
@step('ready')
def _(): visit(HOME + '/'); app(); time.sleep(10); see('front')
