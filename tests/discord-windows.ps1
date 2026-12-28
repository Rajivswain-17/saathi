$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, UIAutomationProvider, WindowsBase, System.Web.Extensions, System.Windows.Forms
$fixture = @'
// A hidden, never-activated fixture handle. Only the synthetic fragment below is addressable by the test reader.
class TestNode : IRawElementProviderFragmentRoot, IValueProvider, IScrollProvider
{
    public static IntPtr Handle;
    public static bool Typed, Private, Title;
    public static string Location = "https://discord.com/channels/@me/123";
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
    public string Css="";
    public bool Focus=false;
    static TestNode Row(string body, double y, bool header) {
        var empty=new TestNode(ControlType.Text,"",260,y,10,10);
        var time=new TestNode(ControlType.Text,"10:30 AM",260,y,70,18);
        var content=new TestNode(ControlType.Text,body,340,y,360,22);
        var hover=Group(700,y,80,30,new TestNode(ControlType.Button,"private",700,y,20,20),
            new TestNode(ControlType.Image,"private",730,y,20,20));
        var named=header ? new TestNode(ControlType.Group,"Nila Today at 10:30 AM "+body,250,y,540,50,
                time,new TestNode(ControlType.Button,"Nila",330,y,80,18),
                Group(255,y,470,30,empty,content),hover)
            : new TestNode(ControlType.Group,body+" Nila Today at 10:30 AM",250,y,540,50,
                Group(255,y,480,30,empty,time,new TestNode(ControlType.Text,"10:30",265,y,50,15),content),hover);
        return new TestNode(ControlType.ListItem,"",240,y,560,50,named);
    }
    public static void Fixture(string layout) {
        Location=layout=="wrong"?"https://discord.com.example.com/channels/@me/123":
            layout=="server"?"https://discord.com/channels/123/456":"https://discord.com/channels/@me/123";
        var first=Row("I will share the report",200,true);
        var next=Row("I will call tomorrow",270,false);
        var preview=Row("private",335,true);
        preview.Css="repliedMessage";
        var edit=new TestNode(ControlType.Edit,"typed",250,700,535,60,
            Group(260,705,450,30,new TestNode(ControlType.Text,"typed",260,705,450,30)));
        var editing=Row("typed",390,false);
        editing.Children.Add(new TestNode(ControlType.Edit,"typed",255,390,500,50){ Parent=editing });
        var list=new TestNode(ControlType.List,"",240,60,560,620,first,next,preview,editing);
        list.Percent=layout=="scroll"?35:100;
        if(layout=="empty") list.Children.Clear();
        var page=new TestNode(ControlType.Document,"title",0,0,1000,800,
            new TestNode(ControlType.List,"left",50,0,190,800,Row("private",150,true)),
            new TestNode(ControlType.List,"left",250,0,20,680,Row("private",150,false)),
            new TestNode(ControlType.List,"private",820,0,170,800,Row("private",150,false)),
            Group(240,50,560,740,list,edit));
        Root=new TestNode(ControlType.Window,"title",0,0,1000,800,page);
    }
    public object GetPropertyValue(int id) {
        if (id == AutomationElement.ControlTypeProperty.Id) return Type.Id;
        if (id == AutomationElement.ClassNameProperty.Id) return Css;
        if (id == AutomationElement.HasKeyboardFocusProperty.Id) return Focus;
        if (id == AutomationElement.NameProperty.Id) {
            if (Label=="typed") Typed=true;
            if (Label=="title") Title=true;
            if (Label=="left" || Label=="private" || Location.Contains("example.com")) Private=true;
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
        foreach (string layout in new[]{"dm","server","scroll","wrong","empty"}) {
            TestNode.Fixture(layout);
            var frame=AutomationElement.FromHandle(TestNode.Handle);
            var page=frame.FindFirst(TreeScope.Children,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document));
            results[layout]=json.DeserializeObject(SaathiReader.ReadDiscord(page,()=>true));
        }
        results["edited"]=TestNode.Typed;
        results["other"]=TestNode.Private;
        results["title"]=TestNode.Title;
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
