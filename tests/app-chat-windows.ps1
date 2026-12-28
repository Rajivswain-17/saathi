$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, UIAutomationProvider, WindowsBase, System.Web.Extensions, System.Windows.Forms
$fixture = @'
// A hidden, never-activated fixture handle. Only the synthetic fragment below is addressable by the test reader.
class TestNode : IRawElementProviderFragmentRoot, IValueProvider, IScrollProvider
{
    public static IntPtr Handle;
    public static bool Typed, Private, Title, Outside;
    public static string Location = "https://www.instagram.com/direct/t/123/?test";
    public static TestNode Root;
    public string Label;
    public Rect Rect;
    public ControlType Type;
    public TestNode Parent;
    public List<TestNode> Children = new List<TestNode>();
    public int Id;
    public double Percent = -1;
    static int next;
    public TestNode(ControlType type, string label, double x, double y, double w, double h, params TestNode[] children) {
        Type=type; Label=label; Rect=new Rect(x,y,w,h); Id=++next;
        foreach (var c in children) { Children.Add(c); c.Parent=this; }
    }

    static TestNode Group(double x, double y, double w, double h, params TestNode[] children) {
        return new TestNode(ControlType.Group, "", x,y,w,h,children);
    }
    static TestNode WA(string body, double y) {
        // Text > Group (preceded by Group "You:") > 3 Groups > DataItem > 3 Groups.
        var content=Group(750,y,210,40,
            new TestNode(ControlType.Group,"You:",750,y,30,20),
            Group(780,y,180,40,new TestNode(ControlType.Text,body,780,y,180,40)));
        var row=new TestNode(ControlType.DataItem,"",310,y,670,40,
            Group(310,y,670,40,Group(310,y,670,40,content)));
        return Group(310,y,670,40,Group(310,y,670,40,Group(310,y,670,40,row)));
    }
    static TestNode IG(string body, double x, double y, double width, string label=null) {
        // Text > Group > matching Group > six more Groups, with no row or list.
        var bubble=new TestNode(ControlType.Group,label ?? body,x,y,width,36,
            Group(x+8,y+4,width-16,28,new TestNode(ControlType.Text,body,x+8,y+4,width-16,28)));
        for (int i=0; i<6; i++) bubble=Group(300,y,700,36,bubble);
        return bubble;
    }
    public static void Fixture(string layout) {
        var sidebar=new TestNode(ControlType.List,"left",40,0,240,700,
            new TestNode(ControlType.DataItem,"left",40,0,240,80,
                new TestNode(ControlType.Text,"left",45,15,225,25)),
            // Some providers give off-pane descendants misleading screen coordinates.
            WA("left",190), IG("left",710,195,250));
        var editor=new TestNode(ControlType.Edit,"typed",310,690,640,65,
            WA("typed",700), IG("typed",460,695,420));
        var composer=Group(300,620,700,160,
            IG("typed",480,625,420), WA("typed",630), editor);
        var chat=new List<TestNode>();
        if (layout=="wa" || layout=="page" || layout=="scroll" || layout=="outer") {
            chat.Add(WA("I will send the design tomorrow",150));
            chat.Add(WA("I will call you on Friday",230));
        }
        if (layout=="ig" || layout=="igPage") {
            chat.Add(IG("I will forward the final version of the budget sheet tomorrow",435,130,550));
            chat.Add(IG("I will share all the proposed changes with you on Monday",315,205,550));
            chat.Add(IG("I will call you tomorrow morning",332,280,640));
            chat.Add(IG("Not a message row",670,360,280,"Other label"));
        }
        if (layout=="grid") {
            chat.Add(new TestNode(ControlType.DataGrid,"",300,80,700,480,
                new TestNode(ControlType.DataItem,"",310,150,680,40,
                    new TestNode(ControlType.Text,"I will call you on Friday",350,150,160,40))));
        }
        if (layout=="scroll" || layout=="outer") chat.Add(WA("outside",40));
        var area=Group(300,100,700,500,chat.ToArray());
        if (layout=="wa" || layout=="ig" || layout=="outer") area.Percent=100;
        if (layout=="scroll") area.Percent=25;
        var outer=Group(280,0,720,790,area,composer,
            // A separate overlay in the editor's rectangle is also unsent.
            WA("typed",690), IG("typed",400,690,470),
            new TestNode(ControlType.DataItem,"typed",320,500,650,60,
                new TestNode(ControlType.Text,"typed",330,500,290,40),
                new TestNode(ControlType.Edit,"typed",700,510,200,45)),
            new TestNode(ControlType.Document,"private",300,510,670,30,WA("private",510),IG("private",400,510,480)));
        if (layout=="outer") outer.Percent=10;
        var page=layout=="closed" ? new TestNode(ControlType.Document,"title",0,0,1000,800,sidebar)
            : new TestNode(ControlType.Document,"title",0,0,1000,800,sidebar,outer);
        Root = new TestNode(ControlType.Window,"title",0,0,1000,800,page);
    }

    public object GetPropertyValue(int id) {
        if (id == AutomationElement.ControlTypeProperty.Id) return Type.Id;
        if (id == AutomationElement.NameProperty.Id) {
            if (Label=="typed" || (Label=="You:" && Rect.Y>=620)) Typed=true;
            if (Label=="outside") Outside=true;
            if (Label=="title") Title=true;
            if (Label=="left" || Label=="private" || !Location.StartsWith("https://www.instagram.com/direct/t/")) Private=true;
            return Label;
        }
        if (id == AutomationElement.IsOffscreenProperty.Id || id==AutomationElement.IsPasswordProperty.Id) return false;
        if (id == AutomationElement.IsControlElementProperty.Id || id == AutomationElement.IsContentElementProperty.Id || id == AutomationElement.IsEnabledProperty.Id) return true;
        return null;
    }
    public object GetPatternProvider(int id) {
        if (id==ScrollPattern.Pattern.Id && Percent>=0) return this;
        return id==ValuePattern.Pattern.Id && (Type==ControlType.Document || Type==ControlType.Edit) ? this : null;
    }
    public bool HorizontallyScrollable { get {return false;} }
    public bool VerticallyScrollable { get {return true;} }
    public double HorizontalScrollPercent { get {return -1;} }
    public double VerticalScrollPercent { get {return Percent;} }
    public double HorizontalViewSize { get {return 100;} }
    public double VerticalViewSize { get {return 25;} }
    public void Scroll(ScrollAmount h, ScrollAmount v) { throw new Exception("no scrolling"); }
    public void SetScrollPercent(double x, double y) { throw new Exception("no scrolling"); }
    public bool IsReadOnly { get { return Type==ControlType.Document; } }
    public string Value { get {
        if (Type==ControlType.Edit) Typed=true;
        if (Label=="private") Private=true;
        return Type==ControlType.Document ? Location : "typed";
    } }
    public void SetValue(string s) { throw new Exception("no input"); }
    public ProviderOptions ProviderOptions { get { return ProviderOptions.ServerSideProvider; } }
    public IRawElementProviderSimple HostRawElementProvider { get { return Parent==null ? AutomationInteropProvider.HostProviderFromHandle(Handle) : null; } }
    public IRawElementProviderFragment Navigate(NavigateDirection d) {
        if (d==NavigateDirection.Parent) return Parent;
        if (d==NavigateDirection.FirstChild && Children.Count>0) return Children[0];
        if (d==NavigateDirection.LastChild && Children.Count>0) return Children[Children.Count-1];
        if (Parent!=null) {
            int n=Parent.Children.IndexOf(this);
            if (d==NavigateDirection.NextSibling && n+1<Parent.Children.Count) return Parent.Children[n+1];
            if (d==NavigateDirection.PreviousSibling && n>0) return Parent.Children[n-1];
        }
        return null;
    }
    public int[] GetRuntimeId() { return Parent==null ? null : new int[] {AutomationInteropProvider.AppendRuntimeId,Id}; }
    public Rect BoundingRectangle { get { return Rect; } }
    public IRawElementProviderSimple[] GetEmbeddedFragmentRoots() { return null; }
    public void SetFocus() { throw new Exception("no focus"); }
    public IRawElementProviderFragmentRoot FragmentRoot { get { return Root; } }
    public IRawElementProviderFragment ElementProviderFromPoint(double x, double y) {return null;}
    public IRawElementProviderFragment GetFocus() {return null;}
}

class FixtureHandle : System.Windows.Forms.NativeWindow
{
    protected override void WndProc(ref System.Windows.Forms.Message m) {
        if (m.Msg == 0x3D && m.LParam.ToInt64() == AutomationInteropProvider.RootObjectId) {
            m.Result=AutomationInteropProvider.ReturnRawElementProvider(m.HWnd, m.WParam, m.LParam,TestNode.Root);
        } else base.WndProc(ref m);
    }
    public void Start() {
        var p=new System.Windows.Forms.CreateParams();
        p.Style=unchecked((int)0x80000000); // no WS_VISIBLE
        p.ExStyle=0x08000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
        p.Width=1000; p.Height=800;
        CreateHandle(p);
        TestNode.Handle=Handle;
    }
}

public static class ChatLayoutFixture
{
    public static void FixtureRun() {
        TestNode.Fixture("closed");
        var ready=new System.Threading.ManualResetEvent(false);
        var t=new System.Threading.Thread(delegate() {
            var frame=new FixtureHandle();
            frame.Start();
            ready.Set();
            System.Windows.Forms.Application.Run();
            GC.KeepAlive(frame);
        });
        t.IsBackground=true;
        t.SetApartmentState(System.Threading.ApartmentState.STA);
        t.Start();
        if (!ready.WaitOne(4000)) throw new Exception("fixture unavailable");
        var results = new Dictionary<string,object>();
        var json = new JavaScriptSerializer();
        foreach (string layout in new[] {"wa","ig","page","igPage","grid","scroll","outer","empty","closed","wrongSite"}) {
            bool wa = layout!="ig" && layout!="igPage" && layout!="wrongSite";
            if (layout=="wrongSite") TestNode.Location="https://instagram.com.example.com/direct/t/123/";
            TestNode.Fixture(layout=="wrongSite" ? "ig" : layout);
            // Only the synthetic document. This does not enumerate the desktop or call Poll.
            var frame = AutomationElement.FromHandle(TestNode.Handle);
            var page = frame.FindFirst(TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
            string output = SaathiReader.ReadPage(page, wa, () => true);
            results[layout]=json.DeserializeObject(output);
        }
        results["edited"]=TestNode.Typed;
        results["other"]=TestNode.Private;
        results["title"]=TestNode.Title;
        results["outside"]=TestNode.Outside;
        Console.WriteLine(json.Serialize(results));
    }
}
'@
$source = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../resources/app-chats.ps1') -Raw
$source = $source.Substring($source.IndexOf('using System;'))
$source = $source.Substring(0,$source.IndexOf("'@"))
$source = "using System.Windows.Automation.Provider;" + $source
Add-Type -TypeDefinition ($source + $fixture) -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, UIAutomationProvider, WindowsBase, System.Web.Extensions, System.Windows.Forms
[ChatLayoutFixture]::FixtureRun()
